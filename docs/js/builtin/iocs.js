// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の IOCS（公開の入口 FFFE8h）：機械語のプログラムが使う、画面、キー、メモリの働き。
//
// 呼び方は技術資料のとおり：(CL) が装置、(CH) がドライブ、IL が命令、ほかの引数は A、B、X、Y と内部 RAM（BL〜DI）。
// 成功は C = 0、失敗は C = 1 と A = エラーの番号。命令ごとの時間は、実機の ROM で測った値に合わせる。
import { codesOf, textOf } from "./bytes.js";
import { Stub, Trap } from "./image.js";
import { calculate } from "./calc.js";
import { functionKey } from "./keys.js";
import { Carry, Im, R, Zero, ms } from "./cpu.js";
import { Columns, Dot, Rows, Sys } from "./screen.js";

/** ヘッダの並びの初めの番地がある所と、並びの終わりの印。 */
const HeaderHead = 0xbfca2,
  HeaderEnd = 0xfffff;
/** FFFDCh の引数：装置、ドライブ、命令。 */
const BasicArgs = 0xbfe00;
const ErrorNone = 1,
  ErrorCommand = 3,
  ErrorRead = 9;

const signed16 = v => (v << 16) >> 16;

/** 画面の命令の時間（ミリ秒。文字数などで変わる命令は別に数える）。 */
const ScreenTime = {
  0x41: 1.05,
  0x44: 0.42,
  0x45: 1.45,
  0x46: 0.4,
  0x47: 6.7,
  0x48: 6.7,
  0x49: 4.65,
  0x4a: 1.3,
  0x4b: 0.88,
  0x4c: 1.05,
  0x4d: 0.9,
  0x51: 18.4,
  0x54: 51.8,
  0x55: 7.7,
  0x56: 7.6,
  0x57: 0.82,
  0x58: 21.9,
};

/** 太い枠の字形。 */
const GuideGlyphs = {
  "[": [0x00, 0x7f, 0x7f, 0x41, 0x41, 0x00],
  "(": [0x00, 0x3e, 0x7f, 0x41, 0x00, 0x00],
  "]": [0x00, 0x41, 0x41, 0x7f, 0x7f, 0x00],
  ")": [0x00, 0x00, 0x41, 0x7f, 0x3e, 0x00],
};

/** IOCS。 */
export class Iocs {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
  }
  /** FFFDCh：CALL で呼ぶ形。引数を内部 RAM と IL に移して、IOCS として続ける。 */
  enterFromBasic() {
    const { m } = this;
    m.wi8(Im.CL, m.r8(BasicArgs));
    m.wi8(Im.CH, m.r8(BasicArgs + 1));
    m.set(R.IL, m.r8(BasicArgs + 2));
    this.enter();
  }
  /** 入口：命令を主処理か装置へ渡す。 */
  enter() {
    const { m } = this,
      command = m.reg(R.IL),
      device = m.i8(Im.CL);
    if (command < 8) {
      this.start(Trap.Iocs, call => this.main(command, call));
      return;
    }
    const header = this.header(device);
    if (header === null) {
      this.start(Trap.Iocs, call => this.fail(call, ErrorNone, true));
      return;
    }
    const entry = m.r24(header + 5) & 0xfffff;
    if (entry === Trap.Device + device * 4) this.enterDevice(device);
    else m.set(R.P, entry); // プログラムがつないだ装置
  }
  /** 装置の入口。 @param {number} device */
  enterDevice(device) {
    const command = this.m.reg(R.IL);
    this.start(Trap.Device + device * 4, call => this.device(device, command, call), device === 1 && command === 0x43);
  }
  /**
   * 引数を読み、働きを動かし、終わったら結果をレジスタに入れて戻る。
   * @param {number} trap 呼ばれた入口。
   * @param {(call: object) => number | Iterator | void} work 引数と結果（a、b、i、x、y、c、z）を受け取り、かかる
   *   サイクル数か、ジェネレーターを返す。
   * @param {boolean} [keepI=false] I も結果として返すか。
   */
  start(trap, work, keepI = false) {
    const { m } = this,
      ba = m.reg(R.BA),
      call = { a: ba & 0xff, b: ba >> 8, i: m.reg(R.I), x: m.reg(R.X), y: m.reg(R.Y), c: 0, z: 0 },
      regs = { [R.BA]: ba, [R.I]: call.i, [R.X]: call.x, [R.Y]: call.y, [R.S]: m.reg(R.S), [R.U]: m.reg(R.U) },
      imem = Array.from({ length: 12 }, (_, i) => m.i8(Im.BL + i)),
      result = work(call),
      generator = result && typeof result === "object" ? result : null;
    const done = () => {
      m.set(R.BA, (call.b << 8) | (call.a & 0xff));
      if (keepI) m.set(R.I, call.i);
      m.set(R.X, call.x);
      m.set(R.Y, call.y);
      m.set(R.F, (m.reg(R.F) & ~(Carry | Zero)) | (call.c ? Carry : 0) | (call.z ? Zero : 0));
      m.set(R.P, Stub.Return);
    };
    m.enter("iocs", generator, {
      until: m.cycles + (typeof result === "number" ? result : 100),
      done,
      saved: { trap, regs, imem },
    });
  }
  /** 失敗の結果にする。 */
  fail(call, error, zero = false) {
    call.a = error;
    call.c = 1;
    call.z = zero ? 1 : 0;
  }

  // ---- 装置の並び ------------------------------------------------------------------------------
  /** ヘッダの番地を順に返す。 @param {number} [from] 初めのヘッダ。 */
  *headers(from = this.m.r24(HeaderHead)) {
    for (let at = from & 0xfffff, n = 0; at !== HeaderEnd && n < 64; at = this.m.r24(at) & 0xfffff, n++) yield at;
  }
  /**
   * 装置のヘッダを探す。
   * @param {number} device 番号。
   * @param {number} [from] 探し始めるヘッダ。
   * @returns {number | null} ヘッダの番地。
   */
  header(device, from) {
    for (const at of this.headers(from)) if (this.m.r8(at + 3) === device) return at;
    return null;
  }
  /** ヘッダにあるドライブの名前（「:」なし）。 @param {number} at ヘッダの番地。 @returns {string[]} */
  driveNames(at) {
    let text = "";
    for (let i = 8; this.m.r8(at + i) && i < 200; i++) text += String.fromCharCode(this.m.r8(at + i));
    return text.split(":").slice(0, -1);
  }
  /**
   * ドライブの名前を探す。
   * @param {number} x 名前の番地（「:」まで。小文字も大文字として見る）。
   * @returns {{header: number, device: number, drive: number, next: number} | null}
   */
  drive(x) {
    const { m } = this,
      name = textOf(m.read(x, 7)).split(":")[0].toUpperCase();
    if (!name || name.length > 6) return null;
    for (const header of this.headers()) {
      const drive = this.driveNames(header).indexOf(name);
      if (drive >= 0) return { header, device: m.r8(header + 3), drive, next: (x + name.length + 1) & 0xfffff };
    }
    return null;
  }
  /** ドライブの名前（「:」まで、空白で 6 文字）。なければ null。 @returns {string | null} */
  driveName(device, drive) {
    const at = this.header(device),
      name = at === null ? null : this.driveNames(at)[drive];
    return name ? (name + ":").padEnd(6) : null;
  }
  /** 主処理（装置によらない 00h〜05h）。 */
  main(command, call) {
    const { m } = this;
    if (command === 0) {
      const found = this.drive(call.x);
      if (!found) this.fail(call, ErrorNone);
      else {
        m.wi8(Im.CL, found.device);
        m.wi8(Im.CH, found.drive);
        call.x = found.next;
        call.y = found.header;
      }
      return ms(2.6);
    }
    if (command === 1 || command === 2) {
      const at = this.header(m.i8(Im.CL), command === 2 ? call.x : undefined);
      if (at === null) this.fail(call, ErrorNone);
      else call.x = at;
      return ms(0.3);
    }
    if (command === 3) {
      const name = this.driveName(m.i8(Im.CL), m.i8(Im.CH));
      if (!name) this.fail(call, ErrorNone);
      else {
        m.store(call.x, codesOf(name));
        call.x += 6;
      }
      return ms(1);
    }
    if (command > 5) this.fail(call, ErrorCommand);
    return ms(1);
  }
  /** 装置の命令。 */
  device(device, command, call) {
    if (command === 0x3f || command === 0x40) return ms(0.2);
    if (device === 0) return this.display(command, call);
    if (device === 1) return this.keyboard(command, call);
    if (device === 3) {
      // プリンタはつないでいない：書いたものは捨てる
      if (command === 0x0b) call.x += call.y;
      else if (command !== 0x08 && command !== 0x09 && command !== 0x0d) this.fail(call, ErrorCommand);
      return ms(0.2);
    }
    if (device === 6) return this.memory(command, call);
    if (device === 8) return this.systm(command, call);
    if (device === 9) return calculate(this.m, command, call);
    this.fail(call, ErrorCommand);
    return ms(0.2);
  }

  // ---- 画面（装置 0） --------------------------------------------------------------------------
  /** (BL)、(BH) の位置に 1 文字置き、(BL) を進める。 */
  putNext(code) {
    const { m } = this,
      col = m.i8(Im.BL);
    m.screen.put(col, m.i8(Im.BH), code);
    m.wi8(Im.BL, col + 1);
  }
  /** 画面の命令。 */
  display(command, call) {
    const { m } = this,
      { screen } = m,
      col = m.i8(Im.BL),
      row = m.i8(Im.BH),
      time = ms(ScreenTime[command] ?? 0.2);
    const report = () => {
      m.wi8(Im.BL, screen.x);
      m.wi8(Im.BH, screen.y);
    };
    switch (command) {
      case 0x08:
      case 0x09:
      case 0x50:
        return time;
      case 0x0a:
      case 0x0c:
      case 0x0e:
        this.fail(call, ErrorRead);
        return time;
      case 0x0b: {
        const text = m.read(call.x, call.y);
        for (const code of text) screen.write(code);
        call.x += text.length;
        call.a = text.at(-1) ?? call.a;
        call.z = 1;
        report();
        return ms(0.3 + text.length * 0.8);
      }
      case 0x0d:
        screen.write(call.a);
        report();
        call.a = 0;
        call.b = 1;
        return ms(1.2);
      case 0x41:
      case 0x57:
        if (row >= Rows || col >= (command === 0x41 ? m.r8(Sys.WindowW) : Columns)) call.c = 1;
        else this.putNext(call.a);
        return time;
      case 0x42: {
        let n = 0;
        for (; call.y > 0 && row < Rows && m.i8(Im.BL) < Columns; call.y--, n++) this.putNext(m.r8(call.x++));
        call.c = call.y > 0 ? 1 : 0;
        return ms(0.5 + n * 0.66);
      }
      case 0x44:
        m.w8(Sys.CursorX, col);
        m.w8(Sys.CursorY, row);
        return time;
      case 0x45:
        m.w8(m.i24(Im.IocsWork) + 9, call.a);
        return time;
      case 0x46:
        m.w8([Sys.Battery, Sys.Mode, Sys.Shift, Sys.Angle][Math.min(col, 3)], call.a);
        screen.symbols();
        return time;
      case 0x47:
      case 0x48:
        for (let i = 0; i < call.a; i++) command === 0x47 ? screen.scrollUp() : screen.scrollDown();
        return time * Math.max(1, call.a);
      case 0x49:
        screen.clearRow(row);
        return time;
      case 0x4a:
        screen.column(signed16(call.x), signed16(call.y), call.a, m.r8(Sys.DotMode));
        call.x = (call.x + 1) & 0xfffff;
        return time;
      case 0x4b: {
        const x = signed16(call.x),
          y = signed16(call.y),
          outside = screen.point(x, y) < 0;
        call.a = outside ? 0 : screen.readColumn(x, y);
        call.c = outside ? 1 : 0;
        call.z = call.a === 0 ? 1 : 0;
        return time;
      }
      case 0x4c:
        screen.plot(signed16(call.x), signed16(call.y), call.a);
        return time;
      case 0x4d: {
        const dot = screen.point(signed16(call.x), signed16(call.y));
        call.a = dot & 0xff;
        call.c = dot < 0 ? 1 : 0;
        return time;
      }
      case 0x4e:
      case 0x4f:
        return this.draw(command, call);
      case 0x51:
        screen.erase();
        return time;
      case 0x52: {
        let n = 0;
        for (; n < call.a; n++) {
          if (m.i8(Im.BL) >= Columns) {
            m.wi8(Im.BL, 0);
            m.wi8(Im.BH, m.i8(Im.BH) + 1);
          }
          if (m.i8(Im.BH) >= Rows) break;
          this.putNext(0x20);
        }
        return ms(0.5 + n * 0.5);
      }
      case 0x54:
        this.insertRows(row & 3, call.a);
        return time;
      case 0x55:
        for (let i = 0; i < 240; i++) m.w8(call.x + i, screen.getByte(i < 120 ? i : 359 - i, row & 3));
        return time;
      case 0x56:
        for (let i = 0; i < 240; i++) screen.setByte(i < 120 ? i : 359 - i, row & 3, m.r8(call.x + i));
        return time;
      case 0x58:
        this.guide(call);
        return time;
    }
    this.fail(call, ErrorCommand);
    return time;
  }
  /** 54h：行 row から下を down 行下げ、空いた行を空白にする。 */
  insertRows(row, down) {
    const { m } = this,
      text = [...m.screen.text];
    for (let to = Rows - 1; to >= row; to--)
      for (let i = 0; i < Columns; i++) m.screen.put(i, to, to - down >= row ? text[(to - down) * Columns + i] : 0x20);
  }
  /** 4Eh：線、4Fh：四角を塗る。 */
  draw(command, call) {
    const { m } = this,
      { screen } = m,
      x0 = signed16(call.x),
      y0 = signed16(call.y),
      x1 = signed16(m.i16(Im.BL)),
      y1 = signed16(m.i16(Im.DL)),
      mode = call.a > Dot.Invert ? Dot.Set : call.a;
    let pattern = m.r16(Sys.Pattern),
      dots = 0;
    const rows = command === 0x4e ? [[y0, y1]] : [];
    if (command === 0x4f) for (let y = y0; ; y += y1 < y0 ? -1 : 1) if ((rows.push([y, y]), y === y1)) break;
    for (const [from, to] of rows) {
      const drawn = screen.line(x0, from, x1, to, mode, pattern);
      ({ pattern } = drawn);
      dots += drawn.dots;
    }
    m.w16(Sys.Pattern, pattern);
    call.x = x1 & 0xffff;
    call.y = y1 & 0xffff;
    return ms(1 + dots * 0.61);
  }
  /** 58h：枠に入れた並び（メニュー）。X = 文字列の並び（1 つずつ FFh で終わる）、A = 数、B = 形。 */
  guide(call) {
    const { m } = this,
      round = call.b & 1,
      row = m.i8(Im.BH);
    if (row >= Rows) return;
    if (!(call.b & 0x80)) m.screen.clearRow(row);
    const place = (code, glyph) => {
      const col = m.i8(Im.BL);
      if (col < Columns) {
        m.screen.put(col, row, code);
        if (glyph) m.screen.drawGlyph(col, row, glyph);
      }
      m.wi8(Im.BL, col + 1);
    };
    const frame = ch => place(ch.charCodeAt(0), GuideGlyphs[ch]);
    for (let n = call.a; n > 0; n--) {
      frame(round ? "(" : "[");
      if (m.r8(call.x) === 0xfe) call.x++;
      for (let i = 0; i < 6; i++) place(m.r8(call.x) >= 0xfe ? 0x20 : m.r8(call.x++));
      frame(round ? ")" : "]");
      while (m.r8(call.x++) !== 0xff);
    }
  }

  // ---- キー（装置 1） --------------------------------------------------------------------------
  /** キーの命令。 */
  keyboard(command, call) {
    const { m } = this,
      { keys } = m,
      every = { raw: true, off: true };
    switch (command) {
      case 0x08:
      case 0x09:
        return ms(0.2);
      case 0x0a:
        call.z = 1;
        return this.readKeys(call, call.y, code => m.w8(call.x++, code));
      case 0x0c:
        return this.readKeys(call, 1);
      case 0x0e: {
        const key = this.look();
        call.a = key ? key.a : 0;
        call.b = key ? 1 : 0;
        call.z = 1;
        return ms(0.4);
      }
      case 0x41:
        return (function* () {
          call.a = yield* keys.getEvent();
          call.b = 1;
          yield ms(0.3);
        })();
      case 0x42: {
        const [event] = keys.events;
        call.a = event ?? 0;
        call.b = event === undefined ? 0 : 1;
        return ms(0.3);
      }
      case 0x43: {
        const finish = key => {
          call.a = key?.a ?? 0;
          call.b = key?.b ?? 0;
          call.i = (call.i & 0xff00) | (key ? 1 : 0);
          call.z = key ? 0 : 1;
          return ms(0.5);
        };
        if (!(call.a & 0x80)) return finish(keys.poll(every));
        return (function* () {
          yield finish(yield* keys.get(every));
        })();
      }
      case 0x44:
        keys.flush();
        keys.type(m.read(call.x, call.a));
        call.x += call.a;
        call.a = 0;
        call.z = 1;
        return ms(0.5);
      case 0x45:
        keys.flush();
        keys.feed = [];
        call.a = 0;
        return ms(0.3);
      case 0x46:
        call.a = 0;
        call.c = 1;
        return ms(0.3);
    }
    this.fail(call, ErrorCommand);
    return ms(0.2);
  }
  /** PF キーなら、割り当てた文字列を次に打ったことにする。 @returns {boolean} PF キーだったか。 */
  expand({ a, b }) {
    const n = a ? 0 : functionKey(b);
    if (n) this.m.keys.feed.unshift(...codesOf(this.m.basic.keyText(n)));
    return n > 0;
  }
  /** 文字の並びとして count 個読む（2 バイトのキーは 00h と番号の 2 文字）。 */
  *readKeys(call, count, take = () => {}) {
    const { keys } = this.m;
    for (let i = 0; i < count; i++) {
      let key;
      do key = yield* keys.get();
      while (this.expand(key));
      if (!key.a) keys.feed.unshift(key.b); // 2 バイト目は、次に読む
      call.a = key.a;
      call.b = 1;
      take(key.a);
    }
    yield ms(0.5);
  }
  /** 次の文字をのぞく（取り出さない）。 */
  look() {
    for (;;) {
      const key = this.m.keys.poll();
      if (!key || key === "off") return null;
      if (this.expand(key)) continue;
      this.m.keys.unget(key);
      return key;
    }
  }

  // ---- メモリの区画（装置 6） ------------------------------------------------------------------
  /** X の名前（8 文字と拡張子 3 文字。間の「.」は飛ばす）と、その次の番地。 */
  blockName(x) {
    const { m } = this,
      dot = m.r8(x + 8) === 0x2e ? 1 : 0;
    return { name: textOf(m.read(x, 8)) + textOf(m.read(x + 8 + dot, 3)), next: (x + 11 + dot) & 0xfffff };
  }
  /** メモリの命令。 */
  memory(command, call) {
    const { m } = this,
      { blocks } = m,
      slot = m.i8(Im.CH);
    if (command === 0x43) {
      const n = m.i24(Im.SI);
      m.store(call.y, m.read(call.x, n));
      call.x = (call.x + n) & 0xfffff;
      call.y = (call.y + n) & 0xfffff;
      return 200 + n * 12;
    }
    if (slot !== 0) {
      this.fail(call, slot === 2 && command === 0x41 ? 4 : 1);
      return ms(0.2);
    }
    switch (command) {
      case 0x2f: {
        const list = blocks.list();
        m.wi24(Im.SI, blocks.free());
        call.y = blocks.end(list);
        call.x = list.at(-1)?.size ?? 0;
        call.a = 0xff;
        return ms(1);
      }
      case 0x41: {
        const { name, next } = this.blockName(call.x),
          found = blocks.find(name);
        call.y = found ? found.at : blocks.end();
        if (found) call.x = next;
        else this.fail(call, 4);
        return ms(1);
      }
      case 0x42: {
        const { name, next } = this.blockName(call.x),
          failed = blocks.resize(name, call.a, call.y);
        if (failed) {
          this.fail(call, failed.error);
          call.y = failed.most ?? call.y;
        } else {
          call.x = next;
          call.a = 0x10;
        }
        return ms(5);
      }
      case 0x45: {
        const { name, next } = this.blockName(call.x),
          made = blocks.add(name);
        if (typeof made === "number") Object.assign(call, { y: made, x: next, a: 0x10, z: 1 });
        else this.fail(call, made.error);
        return ms(1.5);
      }
      case 0x44: {
        const old = this.blockName(call.x),
          fresh = this.blockName(call.y),
          error = blocks.rename(old.name, fresh.name);
        if (error) this.fail(call, error);
        else Object.assign(call, { a: 0, x: old.next, y: fresh.next, z: 1 });
        return ms(1);
      }
      case 0x46: {
        const { name, next } = this.blockName(call.x);
        if (!blocks.find(name)) this.fail(call, 4);
        else {
          blocks.remove(name);
          Object.assign(call, { a: 0x10, x: next, z: 1 });
        }
        return ms(10);
      }
      case 0x48: {
        const { name, next } = this.blockName(call.x),
          made = blocks.addFirst(name);
        if (typeof made === "number") Object.assign(call, { y: made, x: next, a: 0x10, z: 1 });
        else this.fail(call, made.error);
        return ms(10);
      }
      case 0x47:
        blocks.tidy();
        call.a = 0x10;
        call.z = 1;
        return ms(30);
    }
    if (command >= 0x20 && command <= 0x2e) return m.fcs.command(command - 0x20, call);
    this.fail(call, ErrorCommand);
    return ms(0.2);
  }

  // ---- システム（装置 8） ----------------------------------------------------------------------
  /** システムの命令：電源を切る、作業域の大きさ、BASIC の文を動かす。 */
  systm(command, call) {
    const { m } = this;
    if (command === 0x41) return m.keys.powerOff();
    if (command === 0x42) {
      call.c = m.system.resize(call.x, call.y, true) ? 0 : 1;
      return ms(60);
    }
    if (command === 0x43) return m.basic.fromMachine(call);
    this.fail(call, ErrorCommand);
    return ms(0.2);
  }
}
