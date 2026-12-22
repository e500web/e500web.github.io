// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体のファイル：ドライブ（X: ポケットディスク、E: RAM ディスク、S1: メモリの区画）と、開いたファイル。
//
// 名前はどこでも 11 文字（名前 8 + 拡張子 3、空白で埋める）。開いたファイルは中身を配列で持ち、閉じるときに
// ドライブへ書く。BASIC の文（filestatements.js）と、機械語の FCS（fcs.js）が、同じ表を使う。
import { codesOf, textOf, upper } from "./bytes.js";
import { LentName } from "../disk.js";
import { BasicError, Fault, syntax } from "./errors.js";
import { readNumber } from "./expr.js";
import { ms } from "./cpu.js";
import { toInt, zero } from "./num.js";
import { plainText, showsMinus } from "./print.js";
import { T } from "./tokenizer.js";
import { Type } from "./vars.js";

/** FCS のエラーの番号。 */
export const Code = {
  Param: 1,
  NotFound: 2,
  NoFree: 4,
  Protected: 5,
  BadHandle: 6,
  WrongMode: 7,
  InUse: 8,
  Exists: 9,
  NoDrive: 0x0a,
  Differ: 0x0b,
  Full: 0x0c,
  Io: 0x0d,
};
/** FCS のエラー → BASIC のエラー。 */
const BasicFaults = [72, 72, 94, 72, 73, 76, 85, 12, 86, 74, 75, 82, 77, 72];

/** ファイルの働きの失敗。 */
export class FileFault extends Error {
  /** @param {number} code Code の番号。 */
  constructor(code) {
    super(`file fault ${code}`);
    this.code = code;
  }
  /** BASIC のエラーの番号。 */
  get basic() {
    return BasicFaults[this.code] ?? Fault.Io;
  }
}
const fail = code => {
  throw new FileFault(code);
};

/** 属性のビット：書き込み禁止。 */
export const ProtectBit = 1;
const UsualAttribute = 0x20;
/** ファイルの終わりの印。 */
export const EndMark = 0x1a;
/** 省いたときのドライブの名前がある番地。 */
const DefaultDrive = 0xbfc7d;

/** 名前 11 文字 → 「NAME.EXT」。 */
export const shortName = name => {
  const [base, extension] = [name.slice(0, 8).trimEnd(), name.slice(8).trimEnd()];
  return extension ? `${base}.${extension}` : base;
};
/** pattern（? は何でもよい）に名前が当たるか。 */
export const matches = (pattern, name) => [...pattern].every((c, i) => c === "?" || c === name[i]);

// ---- ドライブ ----------------------------------------------------------------------------------
/**
 * ドライブの決まり：
 *   files()                    {name, size, attribute} の並び（順番のとおり）
 *   read(name)                 {bytes, attribute} か null
 *   limit(name)                その名前のファイルに書ける大きさの上限
 *   write(name, bytes, attribute, how)  書く（入りきらなければ Full）
 *   remove(name)、rename(old, fresh)、setAttribute(name, attribute)、free()
 */

/** X:：ポケットディスク（Disk のフォルダ）。 */
class PocketDisk {
  constructor(m) {
    this.m = m;
    this.letter = "X:";
  }
  get fs() {
    return this.m.mod.FS;
  }
  /** @throws {FileFault} ディスクに置けない名前のとき（機械語は、「/」や「.」の入った名前も渡せる）。 */
  path(name) {
    const file = shortName(name);
    return this.fullName(file) === name ? `/x/${file}` : fail(Code.Param);
  }
  /** フォルダの名前 → 11 文字（8.3 の形でなければ null）。 */
  fullName(file) {
    const found = /^([^./]{1,8})(?:\.([^./]{1,3}))?$/.exec(file);
    return found ? upper(found[1].padEnd(8) + (found[2] ?? "").padEnd(3)) : null;
  }
  files() {
    return this.fs
      .readdir("/x")
      .filter(file => file !== LentName && !file.startsWith("."))
      .sort()
      .map(file => ({ file, name: this.fullName(file) }))
      .filter(({ name }) => name)
      .map(({ file, name }) => {
        const { size, mode } = this.fs.stat(`/x/${file}`);
        return { name, size, attribute: UsualAttribute | (mode & 0o200 ? 0 : ProtectBit) };
      });
  }
  read(name) {
    const path = this.path(name);
    if (!this.fs.analyzePath(path).exists) return null;
    const { mode } = this.fs.stat(path);
    return { bytes: this.fs.readFile(path), attribute: UsualAttribute | (mode & 0o200 ? 0 : ProtectBit) };
  }
  limit() {
    return 1024 * 1024;
  }
  write(name, bytes, attribute, how) {
    if (bytes.length > this.limit()) fail(Code.Full);
    const path = this.path(name);
    if (this.fs.analyzePath(path).exists) this.fs.chmod(path, 0o644); // 開いたまま保護をかけたファイルも、閉じるときに書く
    this.fs.writeFile(path, Uint8Array.from(bytes));
    this.fs.chmod(path, 0o644); // 変わったことを Disk が知る
    if (how === "save") this.m.files.saved?.(shortName(name));
  }
  remove(name) {
    this.fs.unlink(this.path(name));
  }
  rename(old, fresh) {
    this.fs.rename(this.path(old), this.path(fresh));
  }
  setAttribute(name, attribute) {
    this.fs.chmod(this.path(name), attribute & ProtectBit ? 0o444 : 0o644);
  }
  free() {
    return 0xffffff;
  }
}

/** RAM ディスクの区画の名前と、1 つの単位の大きさ。 */
const RamFile = "RAMFILE    ",
  Cluster = 256;
/** 区画の中の、ファイル 1 つの見出し（名前 11、属性 1、大きさ 3）と、並びの始まり。 */
const EntrySize = 15,
  EntriesAt = 4;
/** 大きさ（KB）→ ファイルの数の上限と、中身に使える単位の数。 */
function ramShape(kb) {
  const groups = Math.min(8, Math.ceil(kb / 4)),
    table = kb < 45 ? 1 : 2;
  return { most: kb === 2 ? 5 : groups * 8, clusters: kb * 4 - (1 + table + groups) };
}

/** E:：RAM ディスク（S1: の区画 RAMFILE の中に、ファイルを並べて持つ）。 */
class RamDisk {
  constructor(m) {
    this.m = m;
    this.letter = "E:";
  }
  /** 大きさ（KB。なければ 0）。書ける所（used）で数える：IOCS で後ろの空きを広げると、size だけが増える。 */
  get kb() {
    return Math.round((this.m.blocks.find(RamFile)?.used ?? 0) / 1024);
  }
  /** 中身を読む。 */
  load() {
    const bytes = this.m.blocks.body(RamFile)?.bytes;
    if (!bytes) fail(Code.NoDrive);
    const list = [];
    for (let at = EntriesAt; at + EntrySize <= bytes.length && bytes[at];) {
      const size = bytes[at + 12] | (bytes[at + 13] << 8) | (bytes[at + 14] << 16),
        start = at + EntrySize;
      list.push({
        name: textOf(bytes.slice(at, at + 11)),
        attribute: bytes[at + 11],
        bytes: bytes.slice(start, start + size),
      });
      at = start + size;
    }
    return list;
  }
  /** 中身を書く。 */
  store(list) {
    const block = this.m.blocks.find(RamFile),
      start = block.at + 0x22 + EntriesAt,
      body = new Uint8Array(block.used - 0x22 - EntriesAt);
    let at = 0;
    for (const { name, attribute, bytes } of list) {
      const { length } = bytes;
      body.set([...codesOf(name), attribute, length & 0xff, (length >> 8) & 0xff, length >> 16], at);
      body.set(bytes, at + EntrySize);
      at += EntrySize + length;
    }
    this.m.store(start, body);
  }
  /** 作る、大きさを変える、なくす（中身は空になる）。 @param {number} kb @returns {boolean} 入りきらなければ false。 */
  format(kb) {
    const { blocks } = this.m;
    if (!kb) {
      if (blocks.find(RamFile)) blocks.remove(RamFile);
      return true;
    }
    const body = new Uint8Array(kb * 1024 - 0x22);
    body.set([0xff, 0, 5, kb]);
    return blocks.replace(RamFile, body, UsualAttribute, true);
  }
  files() {
    return this.load().map(({ name, attribute, bytes }) => ({ name, attribute, size: bytes.length }));
  }
  read(name) {
    const file = this.load().find(f => f.name === name);
    return file ? { bytes: file.bytes, attribute: file.attribute } : null;
  }
  /** 使っている単位の数（name のファイルを除く）。 */
  used(name = "") {
    return this.load().reduce((sum, f) => sum + (f.name === name ? 0 : Math.ceil(f.bytes.length / Cluster)), 0);
  }
  limit(name) {
    return (ramShape(this.kb).clusters - this.used(name)) * Cluster;
  }
  write(name, bytes, attribute) {
    if (bytes.length > this.limit(name)) fail(Code.Full);
    const list = this.load(),
      file = { name, attribute, bytes: Uint8Array.from(bytes) },
      at = list.findIndex(f => f.name === name);
    if (at >= 0) list[at] = file;
    else if (list.length >= ramShape(this.kb).most) fail(Code.Full);
    else list.push(file);
    this.store(list);
  }
  remove(name) {
    this.store(this.load().filter(f => f.name !== name));
  }
  rename(old, fresh) {
    this.store(this.load().map(f => (f.name === old ? { ...f, name: fresh } : f)));
  }
  setAttribute(name, attribute) {
    this.store(this.load().map(f => (f.name === name ? { ...f, attribute } : f)));
  }
  free() {
    if (!this.kb) fail(Code.NoDrive);
    return this.limit("");
  }
}

/** S1:：メモリの区画。 */
class MemoryBlocks {
  constructor(m) {
    this.m = m;
    this.letter = "S1:";
  }
  files() {
    const { m } = this;
    return m.blocks.list().map(({ at, name, used }) => ({ name, size: used - 0x22, attribute: m.r8(at + 0x0c) }));
  }
  read(name) {
    return this.m.blocks.body(name);
  }
  limit(name) {
    const { blocks } = this.m,
      old = blocks.find(name);
    return blocks.free() + (old ? old.used : 0) - 0x22;
  }
  write(name, bytes, attribute) {
    if (!this.m.blocks.replace(name, bytes, attribute)) fail(Code.Full);
  }
  remove(name) {
    this.m.blocks.remove(name);
  }
  rename(old, fresh) {
    const { m } = this,
      { blocks } = m,
      at = blocks.find(old).at,
      which = old === blocks.textName ? "text" : old === blocks.dataName ? "data" : "";
    m.store(at + 1, codesOf(fresh));
    if (which) blocks.choose(which, fresh);
    blocks.locate();
  }
  setAttribute(name, attribute) {
    const { m } = this;
    m.w8(m.blocks.find(name).at + 0x0c, attribute);
  }
  free() {
    return this.m.blocks.free();
  }
}

/** G:：いつも空で、書けないドライブ。 */
class EmptyDrive {
  constructor() {
    this.letter = "G:";
  }
  files() {
    return [];
  }
  read() {
    return null;
  }
  limit() {
    return Infinity; // 大きさを見る前に、書けないことを知らせる
  }
  write() {
    fail(Code.Protected);
  }
  free() {
    return 0;
  }
}

// ---- 開いたファイル ----------------------------------------------------------------------------
/**
 * 開いたファイル（状態の保存のため、値だけを持つ）。
 * @typedef {object} OpenFile
 * @property {number} handle ハンドル。 @property {string} drive @property {string} name
 * @property {number} access ビット 0 読める、1 書ける。 @property {number[]} data 中身。 @property {number} pos 位置。
 * @property {number} attribute @property {boolean} dirty 書いたか。 @property {number} limit 大きさの上限。
 * @property {number} number BASIC のファイル番号（0 は機械語が開いたもの）。
 * @property {number} how BASIC の開き方（1 INPUT、2 OUTPUT、3 APPEND）。
 */
export const CanRead = 1,
  CanWrite = 2;
/** 標準の 3 つ（画面、キー、プリンタ）の次のハンドルと、一緒に開ける数（X: は別に数える）。 */
const FirstHandle = 3,
  MostHandles = 16,
  MostOpen = 2,
  MostDiskOpen = 6;
/** 機械語が見る、ハンドルの表。 */
export const HandleTable = 0xbfc6d;
/** S1: を書き足すときに増やせる大きさ。 */
const AppendRoom = 0x400;
/** 数の項目の桁と、INPUT # の文字列の長さの上限。 */
const PrintField = 20,
  MostField = 254;

/** ファイル。 */
export class Files {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
    this.disk = new PocketDisk(m);
    this.ram = new RamDisk(m);
    this.memory = new MemoryBlocks(m);
    this.empty = new EmptyDrive();
    /** @type {OpenFile[]} */
    this.open = [];
    /** BASIC の SAVE で X: に書いたときに呼ぶ関数（名前を渡す）。 */
    this.saved = null;
    /** 文を実行するたびに増える数と、その文がエラーで終わったか（loader.js が LOAD の終わりを知るため）。 */
    this.activity = 0;
    this.failed = false;
  }
  /** 保存する状態。 */
  state() {
    return this.open;
  }
  restore(open) {
    this.open = open ?? [];
  }

  // ---- ドライブと名前 --------------------------------------------------------------------------
  /**
   * ドライブの名前（「:」まで）→ ドライブ。
   * @throws {FileFault} ないとき。
   */
  drive(letter) {
    switch (letter) {
      case "X:":
        return this.m.mod.FS?.analyzePath("/x").exists ? this.disk : fail(Code.Io);
      case "E:":
        return this.ram.kb ? this.ram : fail(Code.NoDrive);
      case "S1:":
        return this.memory;
      case "G:":
        return this.empty;
      case "Y:":
      case "CAS:":
        return fail(Code.Io);
      default:
        return fail(Code.NoDrive);
    }
  }
  /** 省いたときのドライブ。 */
  get usualDrive() {
    return textOf(this.m.read(DefaultDrive, 6)).split(":")[0] + ":";
  }
  set usualDrive(letter) {
    this.m.store(DefaultDrive, [...codesOf(letter.padEnd(6)), 0]);
  }
  /**
   * 文字列の先頭のドライブの名前を、省いたときのドライブにする。
   * @param {string} text
   * @returns {string | null} 「:」の後ろ。ドライブの名前がなければ null。
   */
  takeDrive(text) {
    const colon = text.indexOf(":");
    if (colon < 0) return null;
    if (colon > 5) throw new BasicError(Fault.BadDrive);
    this.usualDrive = upper(text.slice(0, colon + 1));
    return text.slice(colon + 1);
  }
  /**
   * BASIC の名前を読む。
   * @param {string} text "E:NAME.EXT" など。
   * @param {{basic?: boolean, wild?: boolean}} [options] basic：拡張子を省いたら .BAS、wild：? と * を使えるか。
   * @returns {{drive: string, name: string}}
   */
  parse(text, { basic = false, wild = false } = {}) {
    const rest = this.takeDrive(text) ?? text,
      bad = () => {
        throw new BasicError(Fault.BadFileName);
      },
      parts = rest.split(".");
    if (parts.length > 2) bad();
    const fill = (part, width) => {
      let out = "";
      for (const c of part) {
        if (c === "*" || c === "?") {
          if (!wild) bad();
          out += c === "*" ? "?".repeat(Math.max(0, width - out.length)) : c;
        } else if (!/[ #-)\-0-9@-Z^-{}\xa6-\xaf\xb1-\xdf]/.test(c)) bad();
        else out += upper(c);
      }
      return out.slice(0, width).padEnd(width);
    };
    const name = fill(parts[0], 8) + (parts.length === 2 ? fill(parts[1], 3) : basic ? "BAS" : "   ");
    return { drive: this.usualDrive, name };
  }

  // ---- 開く、閉じる ----------------------------------------------------------------------------
  /** 開いているか（書く側がいれば、どちらも使えない）。 */
  inUse(drive, name) {
    return this.open.some(f => f.drive === drive && f.name === name);
  }
  /**
   * 開くか、作る。
   * @param {string} letter ドライブの名前。
   * @param {string} name 11 文字。
   * @param {number} access CanRead、CanWrite のビット。
   * @param {boolean} [create=false] 中身を空にして作るか。
   * @param {object} [more] 覚えておくもの（number、how）。
   * @returns {OpenFile}
   * @throws {FileFault}
   */
  openFile(letter, name, access, create = false, more = {}) {
    const drive = this.drive(letter),
      onDisk = letter === "X:";
    if (!name.trim()) fail(Code.NotFound);
    const count = this.open.filter(f => (f.drive === "X:") === onDisk).length;
    if (count >= (onDisk ? MostDiskOpen : MostOpen)) fail(Code.NoFree);
    if (create && letter === "G:") fail(Code.Protected);
    const old = drive.read(name);
    if (!create && !old) fail(Code.NotFound);
    if (old && this.inUse(letter, name)) fail(Code.InUse);
    const attribute = old?.attribute ?? UsualAttribute;
    if (access & CanWrite && attribute & ProtectBit) fail(Code.Protected);
    if (create) drive.write(name, [], create && !old ? UsualAttribute : attribute);
    let handle = FirstHandle;
    while (this.open.some(f => f.handle === handle)) handle++;
    if (handle >= MostHandles) fail(Code.NoFree);
    let limit = access & CanWrite ? drive.limit(name) : 0;
    if (letter === "S1:" && !create) limit = Math.min(limit, (old?.bytes.length ?? 0) + AppendRoom);
    const file = {
      ...{ handle, drive: letter, name, access, attribute, limit, pos: 0, dirty: create, number: 0, how: 0 },
      ...{ data: create ? [] : [...old.bytes], ...more },
    };
    this.open.push(file);
    this.m.w8(HandleTable + handle, handle);
    return file;
  }
  /**
   * 閉じる（書いていれば、ドライブに書く）。
   * @param {OpenFile} file
   * @param {string} [how] save：SAVE の文。
   * @param {boolean} [mark=false] 入るなら、終わりの印を付けるか。
   * @throws {FileFault} 開いた後に空きが減って、入りきらないとき（入る分だけ書いてから）。
   */
  close(file, how, mark = false) {
    this.open = this.open.filter(f => f !== file);
    this.m.w8(HandleTable + file.handle, 0xff);
    if (!file.dirty && !mark) return;
    const drive = this.drive(file.drive),
      room = Math.max(0, drive.limit(file.name));
    if (mark && file.pos < Math.min(file.limit, room)) file.data[file.pos] = EndMark;
    drive.write(file.name, file.data.slice(0, room), file.attribute, how);
    if (file.data.length > room) fail(Code.Full);
  }
  /** BASIC の OPEN のファイルを閉じる：書いた E: と S1: のファイルには、終わりの印を付ける。 */
  closeNumbered(file) {
    this.close(file, "", file.how >= 2 && file.drive !== "X:");
  }
  /**
   * BASIC のファイルをすべて閉じる。
   * @param {boolean} [every=false] 機械語が開いたものも。
   * @returns {FileFault | null} 初めの失敗（失敗しても、残りは閉じる）。
   */
  closeAll(every = false) {
    let fault = null;
    for (const file of [...this.open]) {
      try {
        if (file.number) this.closeNumbered(file);
        else if (every) this.close(file);
      } catch (error) {
        if (!(error instanceof FileFault)) throw error;
        fault ??= error;
      }
    }
    return fault;
  }
  /** BASIC の文が、ファイルをすべて閉じる。 @throws {BasicError} 書ききれなかったとき（すべて閉じてから）。 */
  finish() {
    const fault = this.closeAll();
    if (fault) throw new BasicError(fault.basic);
  }

  // ---- 読み書き --------------------------------------------------------------------------------
  /**
   * 今の位置から読む。
   * @param {OpenFile} file
   * @param {number} count
   * @param {boolean} [whole=true] 終わりの印でも止まらないか（止まるときは、印の上で止まる）。
   */
  read(file, count, whole = true) {
    let end = Math.min(file.data.length, file.pos + count);
    if (!whole) {
      const mark = file.data.indexOf(EndMark, file.pos);
      if (mark >= 0 && mark < end) end = mark;
    }
    const out = Uint8Array.from(file.data.slice(file.pos, end));
    file.pos = end;
    return out;
  }
  /** 今の位置に書く。 @throws {FileFault} 入りきらないとき（S1: は入る分だけ書き、ほかは何も書かない）。 */
  write(file, bytes) {
    const room = Math.max(0, file.limit - file.pos),
      fits = bytes.length <= room,
      part = fits ? bytes : file.drive === "S1:" ? bytes.slice(0, room) : [];
    for (const b of part) file.data[file.pos++] = b;
    file.dirty = true;
    if (!fits) fail(Code.Full);
    return part.length;
  }

  // ---- BASIC の番号のファイル ------------------------------------------------------------------
  /** 番号のファイル。 @throws {BasicError} File not open。 */
  numbered(number) {
    if (number < 1) throw new BasicError(Fault.OutOfRange);
    const file = this.open.find(f => f.number === number);
    if (!file) throw new BasicError(Fault.NotOpen);
    return file;
  }
  /** 読むファイル。 */
  reading(number) {
    const file = this.numbered(number);
    if (file.how !== 1) throw new BasicError(Fault.Mode);
    return file;
  }
  /** 終わりに来たか。 */
  ended(file) {
    return file.pos >= file.data.length || file.data[file.pos] === EndMark;
  }
  /** EOF、LOF、LOC。 */
  status(token, number) {
    if (token === T.EOF) return this.ended(this.reading(number)) ? -1 : 0;
    const file = this.numbered(number);
    if (token === T.LOF) return file.data.length;
    const block = file.pos >> 8;
    if (file.drive === "X:") return block + 1;
    return file.how === 1 && (file.pos & 0xff || !block) ? block + 1 : block;
  }
  /** DSKF：空き。 @param {Num | string} value ドライブの名前か番号（1 X:、2 Y:、3 E:）。 */
  space(value) {
    let letter;
    if (typeof value === "string") {
      if (!value) throw new BasicError(Fault.BadFileName);
      if (this.takeDrive(value) !== "") syntax();
      letter = this.usualDrive;
    } else {
      const n = toInt(value, 0, 255);
      if (n < 1) throw new BasicError(Fault.OutOfRange);
      letter = ["X:", "Y:", "E:"][n - 1] ?? "";
    }
    return this.guard(() => this.drive(letter).free());
  }
  /** FileFault を BASIC のエラーに変えて、働きを動かす。 */
  guard(work) {
    try {
      return work();
    } catch (error) {
      throw error instanceof FileFault ? new BasicError(error.basic) : error;
    }
  }
  /** INPUT$(n,#番号)。 */
  readText(number, count) {
    const file = this.reading(number);
    if (file.drive === "X:") throw new BasicError(Fault.BadDrive);
    return textOf(this.read(file, count));
  }
  /** 「番号,」を読む（# は読んである）。 */
  numberComma(b) {
    const number = b.expr.integer(0, 255);
    b.expr.expect(0x2c);
    return number;
  }
  /**
   * PRINT #番号,項目…：数は「符号か空白 + 数字 + 空白」。「,」の前の項目は 20 の倍数の文字数にする。
   * @param {import("./basic.js").Basic} b
   */
  print(b) {
    const { expr } = b,
      number = expr.integer(0, 255),
      file = this.numbered(number);
    expr.expect(0x2c);
    if (file.how < 2) throw new BasicError(Fault.Mode);
    const { pos, data } = file,
      before = data.length;
    let text = "",
      open = false; // 最後が「;」か「,」か
    while (!b.atEnd()) {
      const value = expr.logic(),
        after = expr.peek();
      let item = value;
      if (typeof value !== "string") {
        const plain = expr.plain(value);
        item = (showsMinus(plain) ? "-" : " ") + plainText(plain) + " ";
      }
      open = after === 0x2c || after === 0x3b;
      if (after === 0x2c) item = item.padEnd(Math.max(1, Math.ceil(item.length / PrintField)) * PrintField);
      text += item;
      if (open) b.pos++;
      else if (!b.atEnd()) syntax();
    }
    if (!open) text += "\r\n";
    b.cost += ms(3 + text.length * 0.1);
    try {
      this.write(file, codesOf(text));
    } catch (error) {
      if (!(error instanceof FileFault)) throw error;
      if (file.drive !== "S1:") {
        file.pos = pos;
        data.length = Math.min(before, data.length);
      }
      throw new BasicError(error.basic);
    }
  }
  /** INPUT #番号,変数…。 @param {import("./basic.js").Basic} b */
  input(b) {
    const file = this.reading(this.numberComma(b)),
      { expr, vars } = b;
    do {
      const place = expr.variable(true),
        isText = place.type === Type.String,
        item = this.field(file, isText);
      b.cost += ms(3 + item.length * 0.3);
      vars.set(place, isText ? item : item.trim() ? readNumber(item.toUpperCase()).num : zero());
    } while (expr.accept(0x2c));
  }
  /** 項目を 1 つ読む。X: では 1 行が 1 つの項目で、文字列には行の終わりの CR LF が残る。 */
  field(file, isText) {
    const { data } = file,
      take = () => (this.ended(file) ? -1 : data[file.pos++]),
      look = () => (this.ended(file) ? -1 : data[file.pos]);
    if (this.ended(file)) throw new BasicError(Fault.PastEnd);
    let text = "";
    if (file.drive === "X:") {
      for (let c = take(); c >= 0; c = take()) {
        text += String.fromCharCode(c);
        if (c === 10 || (c === 13 && look() !== 10)) break;
      }
      return isText ? text.slice(0, MostField) : text;
    }
    let c = take();
    while (c === 0x20) c = take();
    if (c < 0) throw new BasicError(Fault.PastEnd);
    const tail = () => {
      while (look() === 0x20) take();
      const after = look();
      if (after === 0x2c || after === 10) take();
      else if (after === 13) {
        take();
        if (look() === 10) take();
      }
    };
    if (c === 0x22 && isText) {
      for (c = take(); c >= 0 && c !== 0x22; c = take()) text += String.fromCharCode(c);
      if (c >= 0) tail();
      return text.slice(0, MostField);
    }
    for (; c >= 0 && c !== 0x2c && c !== 10; c = take()) {
      if (c === 13) {
        if (look() === 10) take();
        break;
      }
      if (c === 0x20 && !isText) {
        tail();
        break;
      }
      text += String.fromCharCode(c);
    }
    return text.slice(0, MostField);
  }

  // ---- 名前で扱うもの --------------------------------------------------------------------------
  /** 書き換えてよいファイルか確かめる。 @throws {FileFault} */
  changeable(drive, name) {
    const file = drive.files().find(f => f.name === name);
    if (!file) fail(Code.NotFound);
    if (this.inUse(drive.letter, name)) fail(Code.InUse);
    if (file.attribute & ProtectBit) fail(Code.Protected);
  }
  /** 消す。 @param {string} letter @param {string} pattern ? は何でもよい。 */
  remove(letter, pattern) {
    const drive = this.drive(letter),
      names = drive.files().filter(f => matches(pattern, f.name));
    if (!names.length) fail(Code.NotFound);
    for (const { name } of names) {
      this.changeable(drive, name);
      drive.remove(name);
    }
  }
  /** 名前を変える。 */
  rename(letter, old, fresh) {
    const drive = this.drive(letter);
    if (drive.files().some(f => f.name === fresh)) fail(Code.Exists);
    this.changeable(drive, old);
    drive.rename(old, fresh);
  }
}
