// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体：ROM を使わずに PC-E500 の働きをまねる Core。
//
// 画面、キー、BASIC、IOCS、ファイルの働きは JavaScript で書いてあり、CPU（wasm のコア）を動かすのは、機械語の
// プログラムと、時間を過ごすだけの短い並び（image.js の Stub）だけ。プログラムが ROM の入口を呼ぶと、CPU は
// そこで止まり（image.js の Trap）、ここで働きをまねてから、呼んだところへ戻す。
//
// JavaScript の働きは「枠」（frames）に積む。どれもジェネレーターで、次のものを yield する：
//   数            そのサイクル数だけ、CPU に時間を過ごさせる（割り込みは普段どおりに入る）
//   Tick          次の速いタイマー（1/64 秒）まで待つ（キーを待つときなど）
//   {call: 番地}  機械語を呼び、戻るまで待つ
//   PowerOff      電源を切り、入るまで待つ
import { StatusOff } from "../basicram.js";
import { Core } from "../core.js";
import { Basic } from "./basic.js";
import { Blocks } from "./blocks.js";
import { Carry, Im, PowerOff, R, Tick, Zero } from "./cpu.js";
import { Fcs } from "./fcs.js";
import { Files } from "./files.js";
import { RomStart, Stub, Trap, WaitEnd, buildImage, trapAddresses } from "./image.js";
import { Iocs } from "./iocs.js";
import { Keys } from "./keys.js";
import { TextScreen } from "./screen.js";
import { System } from "./system.js";

/** 割り込みのベクタ（RAM）。要因のビットの番号 × 3 を足す。 */
const Vectors = 0xbfcc6;
/** 割り込みの要因を調べる順（ISR のビットの番号）：受信、外部、送信、ON、キー、遅いタイマー、速いタイマー。 */
const InterruptOrder = [5, 6, 4, 3, 2, 1, 0];
const SoftVector = 7,
  SoftOpcode = 0xfe;
/** 割り込みの処理に使う時間（サイクル）：速いタイマー（キーの走査）とほかの要因。 */
const FastCost = 420,
  SlowCost = 200;
/** 時間の遅れをためておく長さ（サイクル）。これより遅れた分は取り戻さない。 */
const MostLate = 6000;
/** Tick を待つ長さの上限（サイクル）。割り込みを止めたプログラムから呼ばれても、戻れるようにする。 */
const TickLimit = 14000;
/** 積める枠の数（割り込みの処理から戻らないプログラムで、増え続けないようにする）。 */
const MostFrames = 24;
/** 時間が進まないまま続けられる手順の数（ROM の番地へ飛び続けるプログラムで、ページを止めないようにする）。 */
const MostStill = 1000;
/** 状態の終わりに付ける、JavaScript の側の状態の印。 */
const StateMark = "E5JS";
/** その形の版。state() の形を変えたら 1 つ増やす（古い状態からは、RAM だけを引き継ぐ）。 */
const StateVersion = 1;

/** ROM を使わない本体。使い方は {@link Core} と同じ。 */
export class BuiltinCore extends Core {
  /**
   * @param {object} mod createE500() で作ったモジュール。
   * @param {number} [ramKB=256] 内蔵 RAM の容量（KB）。
   */
  constructor(mod, ramKB = 256) {
    super(mod, buildImage(), ramKB);
    this.builtin = true;
    const list = trapAddresses(),
      ptr = this.alloc(list.byteLength);
    mod.HEAPU8.set(new Uint8Array(list.buffer), ptr);
    mod._e500_debug_breakpoints(this.handle, ptr, list.length);
    mod._free(ptr);
    [this.memAt, this.imemAt, this.keysAt, this.lcd1At, this.lcd2At] = [0, 1, 2, 3, 4].map(which =>
      mod._e500_view(this.handle, which),
    );
    this.heap = mod.HEAPU8;
    this.ramSize = this.internalKB * 1024;
    this.ramStart = RomStart - this.ramSize;
    this.frames = [];
    /** 速いタイマーの割り込みの数。 */
    this.ticks = 0;
    /** まねていない ROM の番地が呼ばれた記録（番地）。 */
    this.missed = new Set();
    this.screen = new TextScreen(this);
    this.keys = new Keys(this);
    this.system = new System(this);
    this.blocks = new Blocks(this);
    this.files = new Files(this);
    this.fcs = new Fcs(this);
    this.iocs = new Iocs(this);
    this.basic = new Basic(this);
  }

  // ---- メモリとレジスタ ------------------------------------------------------------------------
  /**
   * 番地を、メモリの中身のある番地にする（内蔵 RAM の繰り返しを 1 つにまとめる）。
   * @param {number} a 番地。
   * @returns {number}
   */
  place(a) {
    a &= 0xfffff;
    return a >= 0x80000 && a < RomStart ? (a & (this.ramSize - 1)) | this.ramStart : a;
  }
  /** 1 バイト読む（I/O の働きはない）。 @param {number} a @returns {number} */
  r8(a) {
    return this.heap[this.memAt + this.place(a)];
  }
  /** 2 バイト読む（下の桁が先）。 @param {number} a @returns {number} */
  r16(a) {
    return this.r8(a) | (this.r8(a + 1) << 8);
  }
  /** 3 バイト読む（下の桁が先）。 @param {number} a @returns {number} */
  r24(a) {
    return this.r8(a) | (this.r8(a + 1) << 8) | (this.r8(a + 2) << 16);
  }
  /** 1 バイト書く（RAM でなければ何もしない）。 @param {number} a @param {number} v */
  w8(a, v) {
    a = this.place(a);
    if (a >= 0x80000 && a < RomStart) this.heap[this.memAt + a] = v;
  }
  /** 2 バイト書く。 @param {number} a @param {number} v */
  w16(a, v) {
    this.w8(a, v);
    this.w8(a + 1, v >> 8);
  }
  /** 3 バイト書く。 @param {number} a @param {number} v */
  w24(a, v) {
    this.w16(a, v);
    this.w8(a + 2, v >> 16);
  }
  /** n バイト読む。 @param {number} a @param {number} n @returns {Uint8Array} */
  read(a, n) {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = this.r8(a + i);
    return out;
  }
  /** バイトの並びを書く。 @param {number} a @param {ArrayLike<number>} data */
  store(a, data) {
    for (let i = 0; i < data.length; i++) this.w8(a + i, data[i]);
  }
  /** 内部 RAM の 1 バイト。 @param {number} a @returns {number} */
  i8(a) {
    return this.heap[this.imemAt + (a & 0xff)];
  }
  /** 内部 RAM の 2 バイト。 @param {number} a @returns {number} */
  i16(a) {
    return this.i8(a) | (this.i8(a + 1) << 8);
  }
  /** 内部 RAM の 3 バイト。 @param {number} a @returns {number} */
  i24(a) {
    return this.i16(a) | (this.i8(a + 2) << 16);
  }
  /** 内部 RAM に 1 バイト書く。 @param {number} a @param {number} v */
  wi8(a, v) {
    this.heap[this.imemAt + (a & 0xff)] = v;
  }
  /** 内部 RAM に 2 バイト書く。 @param {number} a @param {number} v */
  wi16(a, v) {
    this.wi8(a, v);
    this.wi8(a + 1, v >> 8);
  }
  /** 内部 RAM に 3 バイト書く。 @param {number} a @param {number} v */
  wi24(a, v) {
    this.wi16(a, v);
    this.wi8(a + 2, v >> 16);
  }
  /** レジスタに書く。 @param {number} id R の番号。 @param {number} v */
  set(id, v) {
    this.mod._e500_set_reg(this.handle, id, v);
  }
  /** S に 3 バイト積む。 @param {number} v */
  push(v) {
    const s = (this.reg(R.S) - 3) & 0xfffff;
    this.set(R.S, s);
    this.w24(s, v);
  }
  /**
   * I/O の番地を読む（LCD など。CPU に読ませる）。
   * @param {number} address
   * @returns {number}
   */
  portRead(address) {
    return this.quick(Stub.Read, address, 0);
  }
  /** I/O の番地に書く（CPU に書かせる）。 @param {number} address @param {number} value */
  portWrite(address, value) {
    this.quick(Stub.Write, address, value);
  }
  /**
   * 短い並びを、割り込みを止めてその場で動かす。
   * @param {number} at Stub の番地。
   * @param {number} x X の値。
   * @param {number} a A の値。
   * @returns {number} 終わったときの A。
   */
  quick(at, x, a) {
    const ids = [R.BA, R.X, R.S, R.P, R.F],
      saved = ids.map(id => this.reg(id)),
      mask = this.i8(Im.IMR);
    this.wi8(Im.IMR, mask & 0x7f);
    this.push(Trap.Returned);
    this.set(R.X, x);
    this.set(R.A, a);
    this.set(R.P, at);
    this.go(200);
    const result = this.reg(R.A);
    ids.forEach((id, i) => this.set(id, saved[i]));
    this.wi8(Im.IMR, mask);
    return result;
  }

  // ---- 実行 ------------------------------------------------------------------------------------
  /**
   * CPU を cycles サイクルまで動かす。Trap に来たら、そこで止まる。
   * @param {number} cycles
   */
  go(cycles) {
    this.mod._e500_debug_run(this.handle, Math.max(1, Math.min(cycles, 1000000)) | 0, 0, -1);
    this.heap = this.mod.HEAPU8;
  }
  /** @override */
  run(cycles) {
    this.heap = this.mod.HEAPU8;
    let now = this.cycles,
      still = 0;
    const end = now + (cycles | 0);
    while (now < end) {
      const before = now;
      this.step(end - now);
      now = this.cycles;
      still = now === before ? still + 1 : 0;
      if (still > MostStill) this.restart();
    }
  }
  /**
   * 次に何かが起きるまで（長くて left サイクル）進める。
   * @param {number} left
   */
  step(left) {
    if (this.status & 1) {
      this.go(left);
      return;
    }
    const p = this.reg(R.P);
    if (p < RomStart || p >= 0x100000) this.go(left);
    else if (p >= Stub.Work && p < WaitEnd) this.stepFrame(left);
    else if (p >= Stub.Return && p < Stub.Write + 3) this.go(Math.min(left, 4));
    else this.trap(p);
  }
  /** 一番上の枠を進める。 @param {number} left */
  stepFrame(left) {
    const frame = this.frames.at(-1);
    if (!frame) {
      this.enter("main", this.basic.main());
      return;
    }
    const now = this.cycles;
    if (frame.until > now) this.go(Math.min(left, frame.until - now));
    else if (frame.tick === this.ticks && now < frame.limit) this.go(Math.min(left, frame.limit - now));
    else this.advance(frame);
  }
  /**
   * 枠を積んで、動かし始める。
   * @param {string} kind 枠の種類（"main"、"iocs" など。状態の保存で見分ける）。
   * @param {Iterator | null} work 働き（なければ、until まで時間を過ごすだけ）。
   * @param {object} [more] 枠に覚えておくもの。done は、終わったときに呼ぶ関数。
   */
  enter(kind, work, more = {}) {
    if (this.frames.length >= MostFrames) this.frames.splice(1, 1);
    const frame = { kind, work, until: this.cycles, tick: -1, limit: 0, calling: false, stack: 0, ...more };
    this.frames.push(frame);
    this.set(R.P, Stub.Work);
    if (work) this.advance(frame);
  }
  /**
   * 枠の働きを、次に待つところまで進める。
   * @param {object} frame 一番上の枠。
   * @param {unknown} [value] yield の値として渡すもの。
   */
  advance(frame, value) {
    frame.tick = -1;
    const { done, value: wait } = frame.work ? frame.work.next(value) : { done: true };
    if (this.frames.at(-1) !== frame) return; // 働きの中で、初めからやり直した
    if (done) {
      this.frames.pop();
      frame.done?.(wait);
      return;
    }
    if (typeof wait === "number") {
      frame.until = Math.max(frame.until, this.cycles - MostLate) + wait;
      this.set(R.P, Stub.Work);
    } else if (wait === Tick) {
      frame.until = this.cycles;
      frame.tick = this.ticks;
      frame.limit = this.cycles + TickLimit;
      this.set(R.P, Stub.Wait);
    } else if (wait === PowerOff) {
      this.set(R.P, Stub.Work);
      this.mod._e500_power(this.handle, 1);
    } else {
      frame.calling = true;
      frame.stack = this.reg(R.S);
      this.push(Trap.Returned);
      this.set(R.P, wait.call);
    }
  }
  /** JavaScript から呼んだ機械語が戻った。 */
  returned() {
    const stack = this.reg(R.S);
    let at = this.frames.findLastIndex(f => f.calling && f.stack === stack);
    if (at < 0) at = this.frames.findLastIndex(f => f.calling);
    if (at < 0) {
      this.restart();
      return;
    }
    this.frames.length = at + 1;
    const frame = this.frames[at];
    frame.calling = false;
    frame.until = this.cycles;
    this.advance(frame);
  }
  /** 枠をすべて捨て、BASIC のプロンプトから始める（まねていない ROM の番地が呼ばれたときなど）。 */
  restart() {
    this.frames = [];
    // 壊れたベクタの割り込みが、すぐまた入らないようにする
    this.wi8(Im.ISR, 0);
    this.system.resetVectors();
    this.system.resetStacks();
    this.enter("main", this.basic.main());
  }
  /**
   * ROM の入口に来た。
   * @param {number} p 番地。
   */
  trap(p) {
    if (p === Trap.Interrupt) this.interrupt();
    else if (p === Trap.InterruptDone) this.interruptDone();
    else if (p === Trap.Returned) this.returned();
    else if (p === Trap.Iocs) this.iocs.enter();
    else if (p === Trap.Fcs) this.fcs.enter();
    else if (p === Trap.BasicIocs) this.iocs.enterFromBasic();
    else if (p === Trap.Reserve) this.system.reserve();
    else if (p === Trap.Reset) this.boot();
    else if (p >= Trap.Vector && p < Trap.Vector + 32) {
      this.interruptWork(((p - Trap.Vector) >> 2) & 7);
      this.set(R.P, Stub.Return);
    } else if (p >= Trap.Device && p < Trap.Device + 40) this.iocs.enterDevice((p - Trap.Device) >> 2);
    else {
      this.missed.add(p);
      this.restart();
    }
  }
  /** リセットのあと：RAM を調べ、BASIC を始める。 */
  boot() {
    this.frames = [];
    this.keys.reset();
    this.system.boot();
    this.enter("main", this.basic.main());
  }

  // ---- 割り込み --------------------------------------------------------------------------------
  /** 割り込みのベクタに来た：要因を 1 つ選び、RAM のベクタの処理を呼ぶ。 */
  interrupt() {
    const isr = this.i8(Im.ISR),
      mask = this.i8(Im.IMR);
    let cause = InterruptOrder.find(bit => isr & mask & (1 << bit));
    if (cause === undefined) {
      // 命令 IR は、戻り番地に IR 自身を積む。1 つ進めて、ソフトウェア割り込みの処理を呼ぶ。
      const at = this.reg(R.S) + 2,
        back = this.r24(at);
      if (this.r8(back) !== SoftOpcode) {
        this.wi8(Im.ISR, isr & mask);
        this.set(R.P, Stub.ReturnInterrupt);
        return;
      }
      this.w24(at, back + 1);
      cause = SoftVector;
    }
    const vector = this.r24(Vectors + cause * 3) & 0xfffff;
    if (vector === Trap.Vector + cause * 4) {
      this.interruptWork(cause);
      this.finishInterrupt(cause);
      this.set(R.P, Stub.ReturnInterrupt);
      return;
    }
    if (vector === Trap.Interrupt) {
      this.restart(); // ここへ戻り続けて、預けたレジスタで RAM を壊す
      return;
    }
    // プログラムの処理：レジスタを U に預けて呼ぶ。戻ると InterruptDone に来る。
    this.wi8(Im.IISR, this.i8(Im.IISR) | (1 << cause));
    let u = this.reg(R.U);
    const save = (v, n) => {
      u = (u - n) & 0xfffff;
      if (n === 1) this.w8(u, v);
      else if (n === 2) this.w16(u, v);
      else this.w24(u, v);
    };
    save(this.reg(R.BA), 2);
    save(this.reg(R.I), 2);
    save(this.reg(R.X), 3);
    save(this.reg(R.Y), 3);
    save(cause, 1);
    this.set(R.U, u);
    this.push(Trap.InterruptDone);
    this.set(R.P, vector);
  }
  /** 割り込みの要因を消す。 @param {number} cause ビットの番号。 */
  finishInterrupt(cause) {
    const keep = ~(1 << cause);
    this.wi8(Im.ISR, this.i8(Im.ISR) & keep);
    this.wi8(Im.IISR, this.i8(Im.IISR) & keep);
  }
  /** プログラムの割り込みの処理から戻った：預けたレジスタを戻す。 */
  interruptDone() {
    const u = this.reg(R.U);
    this.finishInterrupt(this.r8(u) & 7);
    this.set(R.Y, this.r24(u + 1));
    this.set(R.X, this.r24(u + 4));
    this.set(R.I, this.r16(u + 7));
    this.set(R.BA, this.r16(u + 9));
    this.set(R.U, u + 11);
    this.set(R.P, Stub.ReturnInterrupt);
  }
  /**
   * 割り込みの初めからの処理（速いタイマーはキーの走査、遅いタイマーは時計の数。ほかは何もしない）。
   * @param {number} cause ISR のビットの番号。
   */
  interruptWork(cause) {
    if (cause === 0) {
      this.ticks++;
      this.keys.scan();
      this.spend(FastCost);
    } else if (cause === 1) {
      this.system.slowTick();
      this.spend(SlowCost);
    }
  }
  /** 割り込みの中で時間を過ごす。 @param {number} cycles */
  spend(cycles) {
    this.set(R.P, Stub.Work);
    this.go(cycles);
  }

  // ---- 状態 ------------------------------------------------------------------------------------
  /** @override */
  reset(clear = false) {
    super.reset(clear);
    this.frames = [];
  }
  /** @override 状態の後ろに、JavaScript の側の状態を付ける。 */
  snapshot() {
    const state = super.snapshot();
    if (!state) return null;
    // 機械語から実行している BASIC の文（SYSTM 43h）の途中なら、戻したときは、その文で BRK を押したことにする
    // （やり直すと、同じ文を 2 度実行する）。機械語には BRK のときと同じ結果を返し、BASIC は元の位置から続ける
    const inner = this.frames.find(f => f.call?.outer)?.call,
      frames = this.frames.map(({ kind, calling, stack, saved, call }) => ({
        ...{ kind, calling, stack },
        saved: call?.outer
          ? { ...saved, broken: true, result: { ...call, outer: null, x: this.basic.pos + 1 } }
          : saved,
      })),
      text = new TextEncoder().encode(
        JSON.stringify({
          version: StateVersion,
          frames,
          ticks: this.ticks,
          text: [...this.screen.text],
          keys: this.keys.state(),
          basic: { ...this.basic.state(), ...inner?.outer },
          files: this.files.state(),
        }),
      ),
      all = new Uint8Array(state.length + text.length + 8);
    all.set(state);
    all.set(text, state.length);
    new DataView(all.buffer).setUint32(all.length - 8, text.length, true);
    all.set(new TextEncoder().encode(StateMark), all.length - 4);
    return all;
  }
  /** @override */
  restore(data) {
    const mark = new TextDecoder().decode(data.slice(-4));
    if (mark !== StateMark) return false;
    const length = new DataView(data.buffer, data.byteOffset).getUint32(data.length - 8, true),
      start = data.length - 8 - length;
    if (start < 0) return false;
    let state;
    try {
      state = JSON.parse(new TextDecoder().decode(data.subarray(start, start + length)));
    } catch {
      return false;
    }
    if (state.version !== StateVersion || !super.restore(data.slice(0, start))) return false;
    this.heap = this.mod.HEAPU8;
    this.ramSize = this.internalKB * 1024;
    this.ramStart = RomStart - this.ramSize;
    this.ticks = state.ticks;
    this.screen.text.set(state.text);
    this.keys.restore(state.keys);
    this.basic.restore(state.basic);
    this.files.restore(state.files);
    this.rebuildFrames(state.frames);
    return true;
  }
  /**
   * IOCS や FCS の結果をレジスタに置いて、呼んだところへ戻る。
   * @param {object} call 結果（a、b、i、x、y、c、z と、I も返すかの keepI）。
   */
  returnCall(call) {
    this.set(R.BA, (call.b << 8) | (call.a & 0xff));
    if (call.keepI) this.set(R.I, call.i);
    this.set(R.X, call.x);
    this.set(R.Y, call.y);
    this.set(R.F, (this.reg(R.F) & ~(Carry | Zero)) | (call.c ? Carry : 0) | (call.z ? Zero : 0));
    this.set(R.P, Stub.Return);
  }
  /**
   * 保存した枠を作り直す。働きの途中は保存できないので、BASIC は文の初めから、IOCS は呼ばれたところからやり直す。
   * @param {object[]} saved snapshot() が覚えたもの。
   */
  rebuildFrames(saved) {
    const p = this.reg(R.P),
      now = this.cycles;
    this.frames = [];
    for (const { kind, calling, stack, saved: call } of saved) {
      const frame = { kind, until: now, tick: -1, limit: 0, calling, stack, saved: call };
      if (kind === "main") {
        const resume = this.basic.resume(calling),
          { keys } = this;
        // 電源を切ったまま保存した：入ったときに画面を点けてから続ける
        frame.work =
          this.status & StatusOff
            ? (function* () {
                yield* keys.wake();
                return yield* resume;
              })()
            : resume;
      } else if (kind === "iocs") {
        // 済んだ働きは、待ちだけを省いて戻る。済んでいなければ、呼ばれたときのレジスタに戻し、入口からやり直す
        const back = () => {
          if (call.broken) for (const id of [R.S, R.U]) this.set(id, call.regs[id]); // 文を実行する前のスタック
          if (call.result) return this.returnCall(call.result);
          for (const [id, value] of Object.entries(call.regs)) this.set(Number(id), value);
          call.imem.forEach((v, i) => this.wi8(Im.BL + i, v));
          this.set(R.P, call.trap);
        };
        if (p >= Stub.Work && p < WaitEnd) {
          back();
          break;
        }
        // 割り込みの処理の中だった：枠を残し、Stub.Work に戻ってきたところで続ける
        Object.assign(frame, { work: null, done: back });
      } else continue;
      this.frames.push(frame);
    }
  }
  /** @override 別の版で作った状態からは、RAM だけを引き継ぐ。 */
  adopt(data) {
    const mark = new TextDecoder().decode(data.slice(-4));
    if (mark !== StateMark) return super.adopt(data);
    const length = new DataView(data.buffer, data.byteOffset).getUint32(data.length - 8, true),
      core = data.slice(0, data.length - 8 - length),
      own = super.snapshot();
    if (!own || own.length !== core.length) return false;
    core.set(own.subarray(own.length - 16, own.length - 8), own.length - 16);
    if (!super.restore(core)) return false;
    this.heap = this.mod.HEAPU8;
    this.ramSize = this.internalKB * 1024;
    this.ramStart = RomStart - this.ramSize;
    this.reset(false);
    return true;
  }
}
