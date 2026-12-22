// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC のプログラム（TEXT の区画）。
//
// 区画の中身は、SAVE したファイルと同じ形：FF 00 00 00、始まりの位置 3 バイト（34h）、終わりの位置 3 バイト、
// パスワード 8 バイト、0D、行…、FF。行は、行番号 2 バイト（上の桁が先）、長さ（中間コード + 0D）、中間コード、0D。
import { restoreTargets } from "../basictext.js";
import { EmptyText, Header } from "./blocks.js";
import { BasicError, Fault, syntax } from "./errors.js";
import { Im } from "./cpu.js";
import { LastLine, Mark, T, elements, listing } from "./tokenizer.js";

/** 区画の先頭から、最初の行まで。 */
const FirstLine = 0x35;
/** 区画の中身の、終わりの位置と、最初の行の場所。 */
const EndAt = 7,
  LinesAt = FirstLine - Header;

/** 後ろの行番号を RENUM で直すキーワード。 */
const Jumps = new Set(["GOTO", "GOSUB", "THEN", "ELSE", "RESTORE", "RESUME", "ARUN", "AUTOGOTO", "ERL"].map(w => T[w]));

/** 行の中間コードを、行の形（番号、長さ、中身、0D）にする。 */
const makeLine = (number, body) => [number >> 8, number & 0xff, body.length + 1, ...body, Mark.End];

/** BASIC のプログラム。 */
export class Program {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
  }
  /** 最初の行の番地。 */
  get first() {
    return this.m.i24(Im.Text) + FirstLine;
  }
  /** 行が 1 つもないか。 */
  get empty() {
    return this.atEnd(this.first);
  }
  /** プログラムの終わりか。 @param {number} at 行の番地。 */
  atEnd(at) {
    return this.m.r8(at) === 0xff || this.m.r8(at + 2) === 0; // 長さ 0 の行（POKE で壊したもの）も、そこで終わり
  }
  /** 次の行の番地。 */
  next(at) {
    return at + 3 + this.m.r8(at + 2);
  }
  /** 行番号。 */
  number(at) {
    return (this.m.r8(at) << 8) | this.m.r8(at + 1);
  }
  /** 行の番地を順に返す。 @param {number} [from] */
  *lines(from = this.first) {
    for (let at = from; !this.atEnd(at); at = this.next(at)) yield at;
  }
  /** number 以上の最初の行の番地（なければ終わりの FF の番地）。 */
  find(number) {
    let at = this.first;
    while (!this.atEnd(at) && this.number(at) < number) at = this.next(at);
    return at;
  }
  /** 番号の行の番地。 @throws {BasicError} なければ Undefined line。 */
  line(number) {
    const at = this.find(number);
    if (this.atEnd(at) || this.number(at) !== number) throw new BasicError(Fault.UndefinedLine);
    return at;
  }
  /** 前の行の番地（最初の行なら null）。 */
  previous(at) {
    let last = null;
    for (const line of this.lines()) {
      if (line >= at) break;
      last = line;
    }
    return last;
  }
  /** 行の中間コード（0D はない）。 */
  body(at) {
    return this.m.read(at + 3, Math.max(0, this.m.r8(at + 2) - 1));
  }
  /** 行を LIST の形の文字にする。 */
  text(at) {
    return `${this.number(at)}:${listing(this.body(at)).text}`;
  }
  /** SAVE する形（区画の中身）。 */
  bytes() {
    return this.m.blocks.body(this.m.blocks.textName).bytes;
  }
  /**
   * 中身を替える。
   * @param {ArrayLike<number>} bytes 区画の中身。
   * @throws {BasicError} 入りきらないとき。
   */
  write(bytes) {
    const { blocks } = this.m;
    if (!blocks.replace(blocks.textName, bytes)) throw new BasicError(Fault.OutOfMemory);
  }
  /** 行の並び（FF はない）を入れる。 */
  writeLines(lines) {
    const head = [...this.bytes().slice(0, LinesAt)],
      end = FirstLine + lines.length;
    head[EndAt] = end & 0xff;
    head[EndAt + 1] = (end >> 8) & 0xff;
    head[EndAt + 2] = end >> 16;
    this.write([...head, ...lines, 0xff]);
  }
  /** 空にする。 */
  clear() {
    this.write(EmptyText);
  }
  /** RUN で「行の位置」に変わった飛び先を、行番号とラベルに戻す。 */
  restore() {
    const bytes = this.bytes();
    let changed = false;
    for (const at of this.lines()) for (const e of elements(this.body(at))) changed ||= e.code < 4;
    if (changed) this.write(restoreTargets(bytes));
  }
  /** 番地の範囲の行（from から to の前まで）を、lines に替える。 */
  splice(from, to, lines) {
    const bytes = [...this.bytes()],
      base = this.first - LinesAt;
    this.writeLines([...bytes.slice(LinesAt, from - base), ...lines, ...bytes.slice(to - base, -1)]);
  }
  /**
   * 行を入れる（中身が空なら消す）。
   * @param {number} number @param {number[]} body 中間コード。
   * @throws {BasicError} 消す行がないとき。
   */
  store(number, body) {
    const at = this.find(number),
      exists = !this.atEnd(at) && this.number(at) === number;
    if (!body.length && !exists) throw new BasicError(Fault.UndefinedLine);
    this.splice(at, exists ? this.next(at) : at, body.length ? makeLine(number, body) : []);
  }
  /** 行番号の範囲を消す。 @param {number} from @param {number} to 両端を含む。 */
  remove(from, to) {
    const start = this.find(from),
      end = this.find(to + 1);
    if (start > end) throw new BasicError(Fault.BadLine);
    this.splice(start, end, []);
  }
  /**
   * 行番号を付け直す。
   * @param {number} first 新しい番号の初め。
   * @param {number} old 付け直し始める行（0 なら最初の行）。
   * @param {number} step 増分。
   */
  renumber(first, old, step) {
    if (this.empty) return;
    const start = old ? this.line(old) : this.first,
      before = this.previous(start),
      numbers = new Map(),
      lines = [...this.lines()];
    let number = first;
    for (const at of lines) {
      const fresh = at >= start;
      numbers.set(this.number(at), fresh ? number : this.number(at));
      if (!fresh) continue;
      if (number > LastLine) throw new BasicError(Fault.IllegalLine);
      number += step;
    }
    if (step < 1 || (before !== null && first <= this.number(before))) throw new BasicError(Fault.IllegalLine);
    const out = [];
    for (const at of lines) {
      const body = [...this.body(at)];
      this.renumberBody(body, numbers);
      out.push(...makeLine(numbers.get(this.number(at)), body));
    }
    this.writeLines(out);
  }
  /** 1 行の中の飛び先を、新しい番号にする。 */
  renumberBody(body, numbers) {
    let jump = false,
      fresh = false;
    for (const { code, at, token } of elements(body)) {
      if (token >= 0) {
        jump = Jumps.has(token);
        fresh = token === T.GOTO || token === T.GOSUB;
        continue;
      }
      if (code === Mark.Line && jump) {
        const old = (body[at + 1] << 8) | body[at + 2],
          number = old === 0 ? 0 : numbers.get(old);
        if (number === undefined) throw new BasicError(Fault.UndefinedLine);
        body[at + 1] = number >> 8;
        body[at + 2] = number & 0xff;
      } else if (fresh && code !== 0x20 && code !== 0x2a && code !== 0x22) syntax();
      if (code !== 0x20) fresh = false;
      if (code === 0x3a) jump = false;
    }
  }
}
