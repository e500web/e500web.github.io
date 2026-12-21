// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の起動と、システム領域・作業域の置き方、遅いタイマーの仕事。
//
// RAM の置き方（上から）：システム領域 BFC00h〜、機械語エリア、IOCS の作業域、BASIC の作業域、S スタック、
// U スタック、名前付きの区画の鎖（blocks.js）。作業域の場所は BFCDEh からの 21 個のポインタにあり、機械語エリアを
// 広げると、その下のものがそろって下がる。
import { codesOf } from "./bytes.js";
import { Devices, KeyTableSize, Table, Trap, address3 } from "./image.js";
import { Im, R } from "./cpu.js";
import { Sys } from "./screen.js";

/** ポインタの表（3 バイト × 21）と、その中の番号。 */
const PointerTable = 0xbfcde,
  PointerCount = 21;
const PointerU = 0,
  PointerS = 1,
  PointerBasic = 16,
  PointerIocs = 19;
/** 起動したときのポインタの値。 */
const FirstPointers = [0xbf21b, 0xbf6a0, ...Array(15).fill(0xbf858), ...Array(3).fill(0xbf9b4), 0xbfc00];
/** 名前付きの区画に使える範囲の終わり（システムの作業の始まり）を持つ番地。 */
export const AreaStart = 0xbfc1b;
const MachineTop = 0xbfc00;
/** 直接実行の行の中間コードを置く大きさ（S スタックの下）。 */
export const DirectSize = 0x100;

/** 自動で電源を切るまでの時間（遅いタイマーの数）の初めの値がある番地。 */
const PowerOffFirst = 0xbfcbc;
/** IOCS の作業域の中：電源を切るまでの残り、遅いタイマーの数。 */
const PowerOffLeft = 0x06,
  SlowCount = 0x0e;
/** 0 まで数え下げる、プログラムのための数（FFFFh は止まっている）。 */
const CountDown = 0xbfd2f;

/** FFFD8h の引数：ポインタの番地と、大きさ。 */
const ReservePointer = 0xbfe03,
  ReserveSize = 0xbfe06;

const bytes = hex => hex.match(/../g).map(h => parseInt(h, 16));
const zeros = n => Array(n).fill(0);

/** BASIC の作業域の初めの値。 */
const BasicWork = [
  ...zeros(14),
  ...bytes("340000ffff0fffff0f00000000000000" + "0700"),
  ...zeros(7),
  ...bytes("0a000a00ff"),
  ...zeros(12),
  0xff,
  ...zeros(15),
  ...Array(26).fill(0x9e), // 変数の初めの文字ごとの型
  ...bytes("c5005c015c015c015c01"),
  ...zeros(4),
  ...bytes("1c1c00"),
  ...codesOf("TEXT    BAS"),
  0,
  ...codesOf("DATA    BAS"),
  ...zeros(6),
  ...bytes("ffff0fffff0f0000ffff0f000000949e00ff00"),
  ...zeros(0x21),
];
/** IOCS の作業域の初めの値。 */
const IocsWorkData = bytes(
  "000050000101ac040000004a0000a80060000000200080000000000014000c00" + "00000000009400052f01013402001700",
);

/** 起動とシステム領域。 */
export class System {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
  }
  pointer(i) {
    return this.m.r24(PointerTable + i * 3);
  }
  /** 直接実行の行の中間コードを置く番地。 */
  get direct() {
    return this.pointer(PointerS) - DirectSize;
  }
  /** スタックを初めの位置に戻す。 */
  resetStacks() {
    const { m } = this;
    m.set(R.S, this.pointer(PointerBasic));
    m.set(R.U, this.direct);
    m.wi8(Im.BP, 0xbe);
    m.wi8(Im.PX, 3);
    m.wi8(Im.PY, 0);
    m.wi8(Im.IMR, 0xe3);
  }
  /** リセットのあと、RAM を調べて（使えなければ作り直して）システム領域を置く。 */
  boot() {
    const { m } = this,
      warm = m.blocks.valid() && this.valid();
    m.wi8(Im.IMR, 0);
    m.wi8(Im.ISR, 0);
    m.wi8(Im.SCR, 2);
    m.wi8(Im.EOL, 0x10);
    if (!warm) this.cold();
    this.systemArea();
    m.wi24(Im.BasicWork, this.pointer(PointerBasic));
    m.wi24(Im.IocsWork, this.pointer(PointerIocs));
    m.blocks.locate();
    m.fcs.reset();
    m.files.closeAll(true);
    m.basic.boot(warm);
    this.resetStacks();
    this.resetPowerOff();
    m.mod._e500_lcd_command(m.handle, 0x3f);
    for (let page = 0; page < 8; page++)
      for (let column = 0; column < 64; column++) {
        m.screen.raw(0, page, column, 0);
        m.screen.raw(1, page, column, 0);
      }
    m.screen.sendStart();
    m.screen.symbols();
  }
  /** 作業域のポインタが使えるか。 */
  valid() {
    const { m } = this,
      p = Array.from({ length: PointerCount }, (_, i) => this.pointer(i));
    if (p[0] !== m.r24(AreaStart) || p.some((a, i) => i && a < p[i - 1]) || p.at(-1) > MachineTop) return false;
    const sizes = FirstPointers.map((a, i) => (FirstPointers[i + 1] ?? MachineTop) - a);
    return p.every((a, i) => i === PointerCount - 1 || p[i + 1] - a >= sizes[i]);
  }
  /** RAM を作り直す。 */
  cold() {
    const { m } = this;
    m.heap.fill(0x9f, m.memAt + m.ramStart, m.memAt + 0xc0000);
    m.w24(AreaStart, FirstPointers[0]);
    FirstPointers.forEach((a, i) => m.w24(PointerTable + i * 3, a));
    m.store(FirstPointers[PointerBasic], BasicWork);
    m.store(FirstPointers[PointerIocs], IocsWorkData);
    m.wi24(Im.BasicWork, FirstPointers[PointerBasic]);
    m.wi24(Im.IocsWork, FirstPointers[PointerIocs]);
    m.blocks.create(FirstPointers[0]);
    m.basic.cold();
  }
  /** 場所の決まったシステム領域に、初めの値を入れる。 */
  systemArea() {
    const { m } = this,
      put = (at, ...items) => m.store(at, items.flat(Infinity));
    const key = i => address3(Table.Keys + i * KeyTableSize),
      back = address3(0xf0020);
    const font = offset => address3(Table.Font + offset);
    put(0xbfc00, bytes("000000000000000030" + "00000c400001000004000000"));
    m.w24(0xbfc15, m.ramStart);
    m.w16(0xbfc18, m.ramSize / 2048);
    put(0xbfc1a, 1);
    put(0xbfc24, 0, 4, 0, 0, 0, 0, 0xff, 0xff);
    put(0xbfc2c, 0, key(0), key(1), key(2), key(3), key(4), key(5), 0, 0, back, 0x24, 1);
    put(0xbfc46, codesOf("FUNCKEY    "), 0, 2);
    put(0xbfc56, 0, back, bytes("ca0099005729577951308200".slice(0, 22)));
    put(0xbfc6a, back, 0, 1, 2, Array(13).fill(0xff), codesOf("X:    "), 0);
    put(Sys.FontLow - 3, address3(Table.InsertGlyph), font(0), font(0x300), font(0x540), font(0xc0), font(0x3c0));
    put(Sys.DotMode, bytes("010002081800002804000000"), address3(Table.Headers), Array(16).fill(0xff));
    put(0xbfcb5, bytes("00000000002b04b0040050"), address3(Table.Matrix), back);
    this.resetVectors();
    put(0xbfd1d, bytes("021400000000000027015000000000000000ffffffff3c2102df04500103011a000000"));
    put(0xbfe40, Array(0xbf).fill(0x20)); // 純正もここを空白で埋めるだけで、プログラムが使える
  }
  /** 割り込みのベクタを、初めの値に戻す。 */
  resetVectors() {
    for (let i = 0; i < 8; i++) this.m.w24(0xbfcc6 + i * 3, Trap.Vector + i * 4);
  }
  /** 自動で電源を切るまでの時間を、初めに戻す。 */
  resetPowerOff() {
    const { m } = this;
    m.w16(m.i24(Im.IocsWork) + PowerOffLeft, m.r16(PowerOffFirst));
  }
  /** 自動で電源を切る時間になったか。 */
  get timeToSleep() {
    return this.m.r16(this.m.i24(Im.IocsWork) + PowerOffLeft) === 0;
  }
  /** 遅いタイマー（約 0.5 秒ごと）の仕事。 */
  slowTick() {
    const { m } = this,
      work = m.i24(Im.IocsWork);
    m.w16(work + SlowCount, m.r16(work + SlowCount) + 1);
    const left = m.r16(CountDown);
    if (left !== 0xffff && left !== 0) m.w16(CountDown, left - 1);
    const sleep = m.r16(work + PowerOffLeft);
    if (m.keys.waiting && sleep > 0) m.w16(work + PowerOffLeft, sleep - 1);
    m.keys.blink = !m.keys.blink;
    m.screen.sendStart();
  }
  /** 遅いタイマーの数（プログラムが時計に使う）。 */
  get slowCount() {
    return this.m.r16(this.m.i24(Im.IocsWork) + SlowCount);
  }

  // ---- 作業域の大きさ --------------------------------------------------------------------------
  /** FFFD8h：作業域（ふつうは機械語エリア）の大きさを変えて、BASIC を始めからにする。 */
  reserve() {
    const { m } = this;
    m.files.closeAll(true);
    this.resize(m.r24(ReservePointer) & 0xfffff, m.r24(ReserveSize));
    m.store(this.direct, Array(DirectSize).fill(0x9f));
    m.fcs.reset();
    m.frames = [];
    this.resetStacks();
    m.enter("main", m.basic.main(true));
  }
  /**
   * 作業域の大きさを変える。
   * @param {number} at ポインタの番地（BFCDEh〜BFD1Ah）。
   * @param {number} size 新しい大きさ。
   * @param {boolean} [live=false] S と U も一緒に動かすか（機械語から呼ばれたとき）。
   * @returns {boolean} 空きが足りないときと、番地が表の外のときは false（何も変えない）。
   */
  resize(at, size, live = false) {
    const { m } = this,
      index = (at - PointerTable) / 3;
    if (!Number.isInteger(index) || index < 0 || index >= PointerCount) return false;
    const here = this.pointer(index),
      next = index === PointerCount - 1 ? MachineTop : this.pointer(index + 1),
      grow = size - (next - here);
    if (grow === 0) return true;
    if (grow > m.blocks.free()) return false;
    const start = m.r24(AreaStart),
      moved = m.read(start, here - start);
    m.blocks.layout({ area: start - grow });
    m.store(start - grow, moved);
    for (let i = 0; i <= index; i++) m.w24(PointerTable + i * 3, this.pointer(i) - grow);
    m.wi24(Im.BasicWork, this.pointer(PointerBasic));
    m.wi24(Im.IocsWork, this.pointer(PointerIocs));
    const shift = v => (v >= start && v <= here ? v - grow : v);
    if (live) {
      m.set(R.S, shift(m.reg(R.S)));
      m.set(R.U, shift(m.reg(R.U)));
      for (const frame of m.frames) frame.stack = shift(frame.stack);
    }
    m.basic.moved(start, here, -grow);
    return true;
  }
}

export { Devices };
