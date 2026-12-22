// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の FCS（公開の入口 FFFE4h）：機械語のプログラムが使う、ファイルの働き。
//
// IL = 番号。開くとハンドル（0〜15）が決まり、後は (CL) = ハンドルで読み書きする。0〜2 は、いつも開いている画面、
// キー、プリンタ。成功は C = 0、失敗は C = 1 と A = エラーの番号。X と Y は、ブロックの読み書き（03h、04h、07h）の
// ほかは残す。
import { codesOf, upper } from "./bytes.js";
import { CanRead, CanWrite, Code, FileFault, HandleTable, matches } from "./files.js";
import { Trap } from "./image.js";
import { Im, R, ms } from "./cpu.js";

const Screen = 0,
  Printer = 2;
const fail = code => {
  throw new FileFault(code);
};

/** FCS。 */
export class Fcs {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
  }
  /** 機械語が開いたファイルを閉じ、ハンドルの表を初めに戻す。 @returns {FileFault | null} 初めの失敗（残りは閉じる）。 */
  reset() {
    const { m } = this;
    let fault = null;
    for (const file of m.files.open.filter(f => !f.number))
      try {
        m.files.close(file);
      } catch (error) {
        if (!(error instanceof FileFault)) throw error;
        fault ??= error;
      }
    m.store(HandleTable, [0, 1, 2, ...Array(13).fill(0xff)]);
    return fault;
  }
  /** 入口。 */
  enter() {
    const { iocs } = this.m,
      number = this.m.reg(R.IL);
    iocs.start(Trap.Fcs, call => this.command(number, call));
  }
  /**
   * 命令を 1 つ動かす。
   * @param {number} number 番号。 @param {object} call 引数と結果（iocs.js の start()）。
   */
  command(number, call) {
    try {
      return this.work(number, call);
    } catch (error) {
      if (!(error instanceof FileFault)) throw error;
      call.a = error.code;
      call.c = 1;
      return ms(1);
    }
  }
  /** (CL) のハンドルのファイル。標準の 3 つは番号のまま返す。 */
  file() {
    const handle = this.m.i8(Im.CL);
    if (handle <= Printer) return handle;
    return this.m.files.open.find(f => f.handle === handle) ?? fail(Code.BadHandle);
  }
  /** 名前（ドライブの名前、「:」、8 文字、「.」はあってもよい、3 文字）を読む。 */
  name(x) {
    const { iocs } = this.m,
      found = iocs.drive(x);
    if (!found) fail(Code.NoDrive);
    const { name, next } = iocs.blockName(found.next);
    return { letter: iocs.driveName(found.device, found.drive).trimEnd(), name: upper(name), next };
  }
  work(number, call) {
    const { m } = this,
      { files } = m;
    switch (number) {
      case 0x00:
      case 0x01: {
        const { letter, name } = this.name(call.x),
          access = number ? call.a & 3 : CanRead | CanWrite,
          file = files.openFile(letter, name, access, !number);
        m.wi8(Im.CL, file.handle);
        call.a = file.attribute;
        return ms(20);
      }
      case 0x02: {
        const file = this.file();
        if (typeof file !== "number") files.close(file);
        call.a = 0x10;
        return ms(10);
      }
      case 0x03:
        return this.readBlock(call);
      case 0x04:
        return this.writeBlock(call);
      case 0x05:
      case 0x08:
        return this.readOne(call, number === 0x08);
      case 0x06: {
        const file = this.file();
        if (file === Screen) m.screen.write(call.a);
        else if (typeof file === "number") {
          if (file !== Printer) fail(Code.WrongMode);
        } else {
          this.need(file, CanWrite);
          files.write(file, [call.a]);
          call.a = 1;
          call.b = 1;
          call.z = 1;
          return ms(1);
        }
        call.a = 0;
        call.b = 1;
        return ms(1.2);
      }
      case 0x07:
        return this.verify(call);
      case 0x09:
        return this.seek(call);
      case 0x0a:
        return this.information(call);
      case 0x10: {
        const all = call.a === 2 ? null : files.closeAll(true),
          fault = this.reset() ?? all;
        if (fault) throw fault;
        return ms(5);
      }
    }
    if (number >= 0x0b && number <= 0x0f) return this.named(number, call);
    return fail(Code.Param);
  }
  /** 開き方を確かめる。 */
  need(file, access) {
    if (!(file.access & access)) fail(Code.WrongMode);
  }
  /** 03h：X へ Y バイト読む。A のビット 0 = 1 なら、終わりの印でも止まらない。 */
  readBlock(call) {
    const { m } = this,
      file = this.file();
    if (typeof file === "number") {
      if (file !== 1) fail(Code.WrongMode);
      return m.iocs.readKeys(call, call.y, code => m.w8(call.x++, code));
    }
    this.need(file, CanRead);
    const bytes = m.files.read(file, call.y, (call.a & 1) !== 0);
    m.store(call.x, bytes);
    call.x = (call.x + bytes.length) & 0xfffff;
    call.z = bytes.length === call.y ? 1 : 0;
    call.a = call.z ? (bytes.at(-1) ?? 0) : 0;
    call.y = bytes.length;
    return ms(1) + bytes.length * 12;
  }
  /** 04h：X から Y バイト書く。 */
  writeBlock(call) {
    const { m } = this,
      file = this.file(),
      bytes = m.read(call.x, call.y);
    if (typeof file === "number") {
      if (file === 1) fail(Code.WrongMode);
      if (file === Screen) for (const code of bytes) m.screen.write(code);
      call.x = (call.x + bytes.length) & 0xfffff;
      call.a = bytes.at(-1) ?? call.a;
      call.b = 0;
      return ms(0.3 + bytes.length * 0.8);
    }
    this.need(file, CanWrite);
    const before = file.pos;
    try {
      m.files.write(file, bytes);
      call.a = bytes.at(-1) ?? 0;
      call.b = 0;
      call.z = 1;
    } finally {
      call.y = file.pos - before;
      call.x = (call.x + call.y) & 0xfffff;
    }
    return ms(1) + bytes.length * 12;
  }
  /** 05h：1 バイト読む、08h：のぞく。終わりなら B = 0。 */
  readOne(call, peek) {
    const { m } = this,
      file = this.file();
    if (typeof file === "number") {
      if (file !== 1) fail(Code.WrongMode);
      if (!peek) return m.iocs.readKeys(call, 1);
      const key = m.iocs.look();
      Object.assign(call, { a: key?.a ?? 0, b: key ? 1 : 0, z: key ? 0 : 1 });
      return ms(0.4);
    }
    this.need(file, CanRead);
    const end = file.pos >= file.data.length,
      code = end ? 0 : file.data[file.pos];
    if (!end && !peek && !(file.drive === "S1:" && code === 0x1a && !(call.a & 1))) file.pos++;
    Object.assign(call, { a: code, b: end ? 0 : 1, z: end ? 1 : 0 });
    return ms(1);
  }
  /** 07h：X からの Y バイトと比べる。 */
  verify(call) {
    const { m } = this,
      file = this.file();
    if (typeof file === "number") fail(Code.Param);
    this.need(file, CanRead);
    const bytes = m.files.read(file, call.y, (call.a & 1) !== 0),
      wrong = bytes.findIndex((v, i) => v !== m.r8(call.x + i)),
      good = wrong < 0 ? bytes.length : wrong;
    file.pos -= bytes.length - good;
    call.x = (call.x + good) & 0xfffff;
    call.y = good;
    if (wrong >= 0) fail(Code.Differ);
    return ms(1) + good * 12;
  }
  /** 09h：位置を変える。A = 0 初めから、1 今から（符号付き）、2 終わりから。(SI) = 位置。 */
  seek(call) {
    const { m } = this,
      file = this.file();
    if (typeof file === "number") fail(Code.NoDrive);
    const offset = m.i24(Im.SI),
      size = file.data.length,
      to = call.a === 0 ? offset : call.a === 1 ? file.pos + ((offset << 8) >> 8) : call.a === 2 ? size - offset : -1;
    if (to < 0 || (to > size && !(file.access & CanWrite))) fail(Code.Param);
    while (file.data.length < Math.min(to, file.limit)) file.data.push(0);
    file.pos = Math.min(to, file.data.length);
    m.wi24(Im.SI, file.pos);
    return ms(1);
  }
  /** 0Ah：A = 0 なら位置と大きさ、1 なら名前。 */
  information(call) {
    const { m } = this,
      file = this.file();
    if (call.a) {
      if (typeof file === "number") fail(Code.NoDrive);
      const { letter, name, attribute } = { letter: file.drive, ...file };
      m.store(call.x, [...codesOf(this.longName(letter, name)), attribute]);
      call.z = 1;
      return ms(1);
    }
    if (typeof file === "number") {
      m.wi24(Im.SI, 0);
      m.wi24(Im.DI, 0);
      call.a = call.b = 0;
      return ms(0.5);
    }
    m.wi24(Im.SI, file.pos);
    m.wi24(Im.DI, file.data.length);
    call.a = file.access;
    call.b = file.attribute;
    return ms(0.5);
  }
  /** ドライブの名前 6 文字、名前 8 文字、「.」、拡張子 3 文字。 */
  longName(letter, name) {
    return `${letter.padEnd(6)}${name.slice(0, 8)}.${name.slice(8)}`;
  }
  /** 0Bh 属性と大きさ、0Ch 探す、0Dh 名前を変える、0Eh 消す、0Fh 空き。 */
  named(number, call) {
    const { m } = this,
      { files, iocs } = m;
    if (number === 0x0f) {
      const found = iocs.drive(call.x);
      if (!found) fail(Code.NoDrive);
      m.wi24(Im.SI, files.drive(iocs.driveName(found.device, found.drive).trimEnd()).free());
      call.a = 0;
      call.z = 1;
      return ms(5);
    }
    const { letter, name, next } = this.name(call.x),
      drive = files.drive(letter);
    if (number === 0x0b) {
      const file = drive.files().find(f => f.name === name) ?? fail(Code.NotFound);
      if (call.a && letter === "E:" && files.inUse(letter, name)) fail(Code.InUse); // E: は、開いたままでは閉じるときに書けない
      if (call.a) drive.setAttribute(name, m.r8(call.y));
      else m.store(call.y, [file.attribute, 0, 0, 0, 0, file.size & 0xff, (file.size >> 8) & 0xff, file.size >> 16]);
    } else if (number === 0x0c) {
      const list = drive.files(),
        step = call.a & 1 ? -1 : 1;
      let at = m.i16(Im.BL);
      while (at >= 0 && at < list.length && !matches(name, list[at].name)) at += step;
      if (at < 0 || at >= list.length) fail(Code.NotFound);
      m.wi16(Im.BL, at);
      m.store(call.y, codesOf(this.longName(letter, list[at].name)));
    } else if (number === 0x0d) {
      const fresh = iocs.blockName(call.y);
      files.rename(letter, name, upper(fresh.name));
      call.x = next;
      call.y = fresh.next;
    } else files.remove(letter, name);
    return ms(10);
  }
}
