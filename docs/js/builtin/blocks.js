// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の RAM に並ぶ、名前付きの区画（プログラム TEXT.BAS、変数 DATA.BAS、S1: のファイルなど）。
//
// 内蔵 RAM の下端 +18h から、区画がすき間なく並び、FFh で終わる。区画の頭（22h バイト）：
//   +00h FBh、+01h 名前 8 + 拡張子 3、+0Ch 属性、+11h 大きさ、+14h 0、+16h 使っている大きさ、+19h 大きさ、
//   +1Ch 0、+1Fh 中身の初めの空き領域の大きさ（どれも 3 バイト。+14h は 2 バイト）。
// ふだんの空きは、変数の区画が持つ。プログラムの区画は後ろの区画の前に詰める。
import { codesOf, le3, textOf } from "./bytes.js";
import { Im } from "./cpu.js";
import { AreaStart } from "./system.js";

export const Header = 0x22;
const Mark = 0xfb,
  End = 0xff;
const AttributeAt = 0x0c,
  SizeAt = 0x11,
  UsedAt = 0x16,
  EndAt = 0x19,
  FrontAt = 0x1f;
/** RAM の頭の長さ（ここから区画が並ぶ）。 */
const ChainStart = 0x18;
/** 変数の区画の、決まった形の部分の長さ（頭と、区画の位置、A〜Z の値）。 */
export const DataFixed = 0x184;
/** 変数の区画の中の、A〜Z の値（1 つ 12 バイト）の始まり。 */
export const FixedVars = 0x4c;
/** BASIC の作業域の中の、プログラムと変数の区画の名前。 */
const TextName = 0x73,
  DataName = 0x7f;

/** プログラムのない TEXT の区画の中身。 */
export const EmptyText = [0xff, 0, 0, 0, 0x34, 0, 0, 0x35, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x0d, 0xff];
/** PF キーの文字列の区画の名前。 */
export const FunctionBlock = "FUNCKEY    ";
/** 起動したときの、PF キーの文字列。 */
const FirstKeys = ["RUN ", "LIST ", "CONT ", "SAVE ", "LOAD ", "INPUT ", "PRINT ", "GOTO ", "GOSUB ", "RETURN "];

/**
 * 区画のバイト列を作る（空きなし）。
 * @param {string} name 名前 8 + 拡張子 3。
 * @param {ArrayLike<number>} body 中身。
 * @param {number} [attribute=0] 属性。
 * @returns {Uint8Array}
 */
export function makeBlock(name, body, attribute = 0x20) {
  const size = Header + body.length,
    out = new Uint8Array(size);
  out.set([Mark, ...codesOf(name.padEnd(11)), attribute]);
  for (const at of [SizeAt, UsedAt, EndAt]) out.set(le3(size), at);
  out.set(body, Header);
  return out;
}

/**
 * PF キーの文字列の区画の中身。
 * @param {string[]} words 10 個の文字列。
 * @returns {number[]}
 */
export function keyBody(words) {
  const text = words.flatMap(w => [...codesOf(w), End]);
  return [0xff, 0, 2, 0, ...le3(Header + 7 + text.length), ...text];
}

/** 名前付きの区画。 */
export class Blocks {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
  }
  get first() {
    return this.m.ramStart + ChainStart;
  }
  /**
   * 区画を順に読む。
   * @returns {{at: number, size: number, used: number, name: string}[]}
   */
  list() {
    const { m } = this,
      out = [];
    for (let at = this.first; at < 0xbfc00 && out.length < 100 && m.r8(at) === Mark;) {
      const size = m.r24(at + SizeAt),
        used = m.r24(at + UsedAt);
      if (size < Header || used < Header || used > size) break; // 壊れた頭から先は、ないものとする
      out.push({ at, size, used, name: textOf(m.read(at + 1, 11)) });
      at += size;
    }
    return out;
  }
  /** 鎖の終わり（FFh）の番地。 */
  end(list = this.list()) {
    const last = list.at(-1);
    return last ? last.at + last.size : this.first;
  }
  /** RAM の頭と区画の並びが使えるか。 */
  valid() {
    const { m } = this;
    if (m.r8(m.ramStart) !== 0x10 || m.r8(m.ramStart + 1) !== 0x12) return false;
    if (m.r16(m.ramStart + 2) !== m.ramSize / 2048) return false;
    const list = this.list(),
      end = this.end(list);
    return (
      list.length > 0 &&
      list.every(b => b.used >= Header && b.used <= b.size) &&
      m.r8(end) === End &&
      end < m.r24(AreaStart)
    );
  }
  /** 区画を初めから作る。 @param {number} area 区画に使える範囲の終わり。 */
  create(area) {
    const { m } = this;
    m.store(m.ramStart, [0x10, 0x12, ...le3(m.ramSize / 2048).slice(0, 2), 0, 1, ...Array(11).fill(0), 0x20, 0x18]);
    m.store(m.ramStart + 19, Array(5).fill(0));
    this.write(
      [
        this.empty("data", "DATA    BAS"),
        this.empty("text", "TEXT    BAS"),
        { bytes: makeBlock("FUNCKEY", keyBody(FirstKeys)) },
        { bytes: makeBlock("AER", [0xff, 0, 4, 1, 0xff]) },
      ].map(b => ({ name: textOf(b.bytes.slice(1, 12)), used: b.bytes.length, ...b })),
      area,
    );
  }
  /** 名前の区画。 @param {string} name 11 文字。 */
  find(name) {
    return this.list().find(b => b.name === name);
  }
  /** 今のプログラムと変数の区画の名前。 */
  get textName() {
    return textOf(this.m.read(this.m.i24(Im.BasicWork) + TextName, 11));
  }
  get dataName() {
    return textOf(this.m.read(this.m.i24(Im.BasicWork) + DataName, 11));
  }
  /** 空のプログラムか変数の区画。 @param {"text" | "data"} which @param {string} name */
  empty(which, name) {
    if (which === "text") return { bytes: makeBlock(name, EmptyText), name };
    const data = new Uint8Array(DataFixed);
    data.set(makeBlock(name, []));
    data.set(le3(DataFixed), UsedAt);
    data.set([0xff, 0, 1, 0], Header);
    for (let i = 0; i < 10; i++) data.set(le3(i < 5 ? FixedVars : DataFixed), Header + 4 + i * 3);
    for (let i = 0; i < 26; i++) data.set([1, 12, 0, 0, 0x41 + i], FixedVars + i * 12);
    return { bytes: data, used: DataFixed, name };
  }
  /** 使うプログラムか変数の区画を変える（なければ作る）。 @param {"text" | "data"} which @param {string} name */
  change(which, name) {
    const found = this.find(name) || this.layout({ change: list => [...list, this.empty(which, name)] });
    if (!found) return false;
    this.choose(which, name);
    this.locate();
    return this.layout();
  }
  /** 使うプログラムか変数の区画の名前を書く。 @param {"text" | "data"} which @param {string} name */
  choose(which, name) {
    this.m.store(this.m.i24(Im.BasicWork) + (which === "text" ? TextName : DataName), codesOf(name));
  }
  /** プログラムと変数の区画の場所を、内部 RAM に書き直す（なければ作る）。 */
  locate() {
    const { m } = this;
    if (!this.find(this.textName) || !this.find(this.dataName)) {
      for (const [which, name, usual] of [
        ["text", this.textName, "TEXT    BAS"],
        ["data", this.dataName, "DATA    BAS"],
      ])
        if (!this.find(name)) this.choose(which, usual);
      const missing = [];
      if (!this.find(this.dataName)) missing.push(this.empty("data", this.dataName));
      if (!this.find(this.textName)) missing.push(this.empty("text", this.textName));
      for (const [name, body] of [
        [FunctionBlock, keyBody(FirstKeys)],
        ["AER        ", [0xff, 0, 4, 1, 0xff]],
      ])
        if (!this.find(name)) missing.push({ bytes: makeBlock(name, body), name });
      if (missing.length) this.layout({ keep: true, change: list => [...list, ...missing] });
    }
    const list = this.list();
    m.wi24(Im.Text, list.find(b => b.name === this.textName)?.at ?? 0);
    m.wi24(Im.Data, list.find(b => b.name === this.dataName)?.at ?? 0);
  }
  /** 空き（区画の中の空きと、鎖の後ろの空き）。 @returns {number} */
  free() {
    const list = this.list();
    return list.reduce((sum, b) => sum + b.size - b.used, 0) + this.m.r24(AreaStart) - this.end(list) - 1;
  }
  /**
   * 区画を並べ直す：どれも使っている大きさに詰め、空きはすべて変数の区画に持たせる。
   * @param {object} [options]
   * @param {number} [options.area] 区画に使える範囲の終わり（省けば今のまま）。
   * @param {(list: {name: string, bytes: Uint8Array}[]) => object[]} [options.change] 区画を足す、消す、替える関数。
   *   bytes は使っている分（変数の区画は、決まった形の部分だけ）。
   * @param {boolean} [options.keep=false] 空きが鎖の後ろに出してあれば（tidy()）、そのままにするか。
   * @returns {boolean} 入りきらなければ false（何も変えない）。
   */
  layout({ area = this.m.r24(AreaStart), change = null, keep = false } = {}) {
    const { m } = this,
      dataName = this.dataName,
      before = this.list(),
      tail = keep && this.end(before) + 1 < area;
    let list = before.map(b => ({
      name: b.name,
      from: b.at,
      length: b.size,
      used: b.used,
      // 空きを後ろに出しておく間は、ほかの区画が持つ空きにも触らない
      spare: tail && b.name !== dataName ? b.size - b.used : 0,
      bytes: m.read(b.at, b.name === dataName ? DataFixed : tail ? b.size : b.used),
    }));
    if (change) list = change(list);
    for (const b of list) {
      b.used ??= b.bytes.length;
      b.spare ??= 0;
    }
    const total = list.reduce((sum, b) => sum + b.used + b.spare, 0);
    if (this.first + total + 1 > area) return false;
    this.write(list, area, tail);
    return true;
  }
  /** 並びを RAM に書く。 @param {object[]} list @param {number} area @param {boolean} [tail] 空きを鎖の後ろに出すか。 */
  write(list, area, tail = false) {
    const { m } = this,
      holder = list.some(b => b.name === this.dataName) ? this.dataName : list[0].name,
      spare = area - 1 - this.first - list.reduce((sum, b) => sum + b.used + (b.spare ?? 0), 0),
      moves = [];
    let at = this.first;
    for (const b of list) {
      const size = b.used + (b.spare ?? 0) + (b.name === holder && !tail ? spare : 0);
      b.bytes.set(le3(size), SizeAt);
      b.bytes.set(le3(size), EndAt);
      b.bytes.set(le3(b.used), UsedAt);
      m.store(at, b.bytes);
      if (b.from !== undefined && b.from !== at) moves.push([b.from, b.from + b.length, at - b.from]);
      if (b.name === holder) m.wi24(Im.Data, at);
      at += size;
    }
    m.w8(at, End);
    m.w24(AreaStart, area);
    m.wi24(Im.Text, this.list().find(b => b.name === this.textName)?.at ?? 0);
    m.basic.movedMany(moves);
  }

  // ---- 機械語から使う働き（IOCS の装置 6） -----------------------------------------------------
  /** 47h：空きを詰める（空きは鎖の後ろに出る）。 */
  tidy() {
    const { m } = this,
      dataName = this.dataName,
      moves = [],
      list = this.list().map(b => ({ ...b, bytes: m.read(b.at, b.name === dataName ? DataFixed : b.used) }));
    let at = this.first;
    for (const b of list) {
      for (const where of [SizeAt, EndAt]) b.bytes.set(le3(b.used), where);
      m.store(at, b.bytes);
      if (at !== b.at) moves.push([b.at, b.at + b.size, at - b.at]);
      at += b.used;
    }
    m.w8(at, End);
    this.locate();
    m.basic.movedMany(moves);
  }
  /**
   * 45h：鎖の後ろに空の区画を作る。
   * @param {string} name 11 文字。
   * @returns {number | {error: number}} 区画の番地。
   */
  add(name) {
    const { m } = this;
    if (this.find(name)) return { error: 9 };
    const at = this.end();
    if (at + Header >= m.r24(AreaStart)) return { error: 0x0c };
    m.store(at, makeBlock(name, []));
    m.w8(at + Header, End);
    return at;
  }
  /**
   * 48h：鎖の初めに空の区画を作る。
   * @param {string} name 11 文字。
   * @returns {number | {error: number}} 区画の番地。
   */
  addFirst(name) {
    if (this.find(name)) return { error: 9 };
    const tail = this.m.r24(AreaStart) - this.end() - 1;
    if (tail < Header || !this.replace(name, [], undefined, true)) return { error: 0x0c };
    return this.find(name).at;
  }
  /**
   * 44h：区画の名前を変える。
   * @param {string} old @param {string} fresh
   * @returns {number} エラーの番号（0 はなし）。
   */
  rename(old, fresh) {
    if (this.find(fresh)) return 9;
    const block = this.find(old);
    if (!block) return 4;
    this.m.store(block.at + 1, codesOf(fresh));
    return 0;
  }
  /**
   * 42h：区画の空き領域の大きさを変える。
   * @param {string} name 11 文字。
   * @param {number} region 0：終わりの空き、1：中身の初め。
   * @param {number} size
   * @returns {null | {error: number, most?: number}} できたら null。
   */
  resize(name, region, size) {
    const { m } = this,
      block = this.find(name);
    if (!block) return { error: 4 };
    const { at } = block,
      end = this.end(),
      tail = m.r24(AreaStart) - end - 1,
      now = region ? m.r24(at + FrontAt) : block.size - block.used,
      grow = size - now;
    if (grow > tail) return { error: 0x0c, most: now + tail };
    const cut = region ? at + Header + now : at + block.size,
      rest = m.read(cut, end + 1 - cut);
    m.store(cut + grow, rest);
    m.w24(at + SizeAt, block.size + grow);
    m.w24(at + EndAt, block.size + grow);
    if (region) {
      m.w24(at + FrontAt, size);
      m.w24(at + UsedAt, block.used + grow);
    }
    this.locate();
    m.basic.moved(at + block.size, end, grow);
    return null;
  }
  /** 区画の中身。 @param {string} name @returns {{bytes: Uint8Array, attribute: number} | null} */
  body(name) {
    const b = this.find(name);
    return b ? { bytes: this.m.read(b.at + Header, b.used - Header), attribute: this.m.r8(b.at + AttributeAt) } : null;
  }
  /**
   * 区画の中身を替える（なければ鎖の後ろに作る）。
   * @param {string} name 11 文字。
   * @param {ArrayLike<number>} body
   * @param {number} [attribute]
   * @param {boolean} [first=false] ないとき、鎖の初めに作るか。
   * @returns {boolean} 入りきらなければ false。
   */
  replace(name, body, attribute, first = false) {
    return this.layout({
      keep: true,
      change: list => {
        const old = list.find(b => b.name === name),
          bytes = makeBlock(name, body, attribute ?? old?.bytes[AttributeAt] ?? 0x20);
        if (!old) return first ? [{ name, bytes }, ...list] : [...list, { name, bytes }];
        Object.assign(old, { bytes, used: bytes.length, spare: 0 });
        return list;
      },
    });
  }
  /** 区画を消す。 @param {string} name */
  remove(name) {
    this.layout({ keep: true, change: list => list.filter(b => b.name !== name) });
    this.locate();
  }
  /** 変数の区画の、使っている大きさ。 @param {number} bytes 決まった形の部分のほかの大きさ。 */
  setVariableSize(bytes) {
    const { m } = this,
      size = DataFixed + bytes;
    if (size > m.r24(m.i24(Im.Data) + SizeAt)) this.layout(); // 空きを、変数の区画に集める
    const at = m.i24(Im.Data);
    m.w24(at + UsedAt, Math.min(size, m.r24(at + SizeAt)));
  }
}
