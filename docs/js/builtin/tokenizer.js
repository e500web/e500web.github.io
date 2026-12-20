// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の中間コード：打った行を中間コードにし、中間コードを LIST の形に戻す。
//
// キーワードは FEh と番号、数は 1Dh と 7 か 12 バイト、飛び先の行番号は 1Fh と 2 バイト（上の桁が先）、飛び先のラベルは
// 「*」1Ch 00h 00h と名前。IF、ELSE、注釈の後ろには 1Eh と、読み飛ばす先までの距離が入る。
import { textOf } from "./bytes.js";
import { BasicError, Fault } from "./errors.js";
import { fromBytes, parse, text as numberText, toBytes, toBig } from "./num.js";
import { Keywords } from "./tables.js";

/** 中間コードの印。 */
export const Mark = { Keyword: 0xfe, Number: 0x1d, Line: 0x1f, Label: 0x1c, Skip: 0x1e, End: 0x0d };
/** 処理の中で名前で使うキーワードの番号。 */
export const T = Object.fromEntries(Keywords.map(([name, token]) => [name, token]));

/** 1 行の中間コードの長さの上限（終わりの 0Dh を含まない）。 */
const MostTokens = 248;
/** 行番号の上限。 */
export const LastLine = 65279;

/** 後ろに行番号が来るキーワード。 */
const LineWords = new Set(
  ["GOTO", "GOSUB", "THEN", "ELSE", "RESTORE", "RESUME", "RUN", "LIST", "LLIST", "DELETE", "AUTO", "RENUM"]
    .concat(["ARUN", "AUTOGOTO"])
    .map(name => T[name]),
);
const isDigit = c => c >= "0" && c <= "9";
const isLetter = c => c >= "A" && c <= "Z";
const isHex = c => isDigit(c) || (c >= "A" && c <= "F");
const upper = c => (c >= "a" && c <= "z" ? c.toUpperCase() : c);
/** キーワードを、初めの文字ごとにまとめた表（並びの順に調べる）。 */
const ByLetter = new Map();
for (const [name, token] of Keywords) {
  if (!ByLetter.has(name[0])) ByLetter.set(name[0], []);
  ByLetter.get(name[0]).push([name, token]);
}

/**
 * 並びの at の所のキーワード（「P.」のような省略形も）を探す。
 * @param {string} s @param {number} at
 * @returns {{token: number, length: number} | null}
 */
function keywordAt(s, at) {
  for (const [name, token] of ByLetter.get(upper(s[at])) ?? []) {
    let n = 1;
    while (n < name.length && upper(s[at + n] ?? "") === name[n]) n++;
    if (n === name.length) return { token, length: n };
    if (s[at + n] === ".") return { token, length: n + 1 };
  }
  return null;
}

/** 行番号が続いてよい所の状態（Maker の refs）。 */
const Refs = { None: 0, Number: 1, Delete: 2, Label: 3, Erl: 4, ErlDone: 5, ErlLess: 6, ErlMore: 7, Deci: 8 };

/** 打った行を中間コードにする作業。 */
class Maker {
  /** @param {string} s 行（1 文字が本体の 1 バイト）。 */
  constructor(s) {
    this.s = s;
    this.at = 0;
    this.out = [];
    this.refs = Refs.None;
    this.chain = 0; // CHAIN の後ろの、かっこの深さ + 1
    this.name = false; // 直前が名前の文字か
    this.afterName = false; // 名前の後ろの $ # ! か
    this.spaced = false; // 名前の後ろの空白を出したか
    this.afterWord = false; // 直前がキーワードか
    this.ifs = []; // 飛び先の距離を待っている IF
    this.rests = []; // 行の終わりまでの距離を待っている ELSE と注釈
  }
  emit(...codes) {
    this.out.push(...codes);
    if (this.out.length > MostTokens) throw new BasicError(Fault.LineBuffer);
  }
  /** 1Eh と距離（後で書く）を出し、その場所を覚える。 */
  skip(list) {
    list.push(this.out.length);
    this.emit(Mark.Skip, 0);
  }
  /** 行の中身を中間コードにする。 @returns {number[]} */
  body() {
    const { s } = this;
    while (this.at < s.length) this.next(s[this.at]);
    const end = this.out.length;
    for (const at of [...this.ifs, ...this.rests]) this.out[at + 1] = end - at;
    return this.out;
  }
  /** 1 つ進める。 @param {string} c 今の文字。 */
  next(c) {
    if (c === " ") {
      this.space();
      return;
    }
    if (c < " ") {
      this.at++; // 制御文字は、文字列と注釈の外では捨てる
      return;
    }
    const spaced = this.spaced;
    this.spaced = this.afterWord = this.afterName = false;
    if (this.refs === Refs.Deci) {
      this.refs = Refs.None;
      if (this.hexDigits(true)) return;
    }
    if (this.refs >= Refs.Erl) {
      if (this.compareLine(c)) {
        this.lineNumber(Number(toBig(this.number().num)));
        return;
      }
    } else if (this.refs === Refs.Label) {
      if (c === ",") this.refs = Refs.Number;
      else if (c === ":") this.refs = Refs.None;
      else if (isDigit(c)) {
        this.char(c);
        return;
      }
    } else if (c === "*" && this.refs) {
      this.at++;
      this.emit(0x2a, Mark.Label, 0, 0);
      this.refs = Refs.Label;
      this.name = true; // ラベルの中では、キーワードを探さない
      return;
    } else if (this.refs && !(c === "," || (c === "-" && this.refs === Refs.Delete) || isDigit(c) || c === '"'))
      this.refs = Refs.None;
    if (this.chain) this.inChain(c);
    if (c === "'") this.note();
    else if (c === '"') this.string();
    else if (c === "&") {
      this.emit(0x26);
      this.at++;
      this.name = false;
      this.hexDigits(false);
    } else if (c === ".") this.takeNumber(spaced);
    else if (isDigit(c)) {
      if ((this.refs === Refs.Number || this.refs === Refs.Delete) && this.lineAhead()) return;
      if (this.name) this.char(c);
      else this.takeNumber(spaced);
    } else if (isLetter(upper(c))) {
      const word = this.name ? null : keywordAt(this.s, this.at);
      if (word) this.keyword(word, spaced);
      else {
        this.char(upper(c));
        this.name = true;
      }
    } else if (c === "*" && this.out.every(code => code === 0x20)) {
      this.char(c); // 行の頭のラベル
      this.name = true;
    } else {
      this.afterName = this.name && (c === "$" || c === "#" || c === "!");
      this.name = false;
      this.char(upper(c));
    }
  }
  char(c) {
    this.at++;
    this.emit(c.charCodeAt(0));
  }
  /** 空白：キーワードの直後の 1 つは捨て、ほかは残す。 */
  space() {
    if (!this.s.slice(this.at).trim()) {
      this.at = this.s.length; // 行の終わりの空白は捨てる（注釈と文字列の中は残る）
      return;
    }
    this.at++;
    if (this.afterWord) {
      this.afterWord = false;
      return;
    }
    if ((this.name || this.afterName) && !this.atHeadLabel()) this.spaced = true;
    this.name = this.afterName = false;
    this.emit(0x20);
  }
  /** 今までに出したのが、行の頭の *ラベル だけか。 */
  atHeadLabel() {
    return /^ *\*[A-Z0-9]*$/.test(textOf(this.out));
  }
  /** 名前の後ろの空白を 1 つ捨てる（後ろにキーワードか数が来たとき）。 */
  dropSpace(spaced) {
    if (spaced) this.out.pop();
  }
  /** CHAIN の後ろ：かっこの外の「,」の次は行番号。 */
  inChain(c) {
    if (c === "(") this.chain++;
    else if (c === ")") this.chain--;
    else if (c === ":") this.chain = 0;
    else if (c === "," && this.chain === 1) {
      this.chain = 0;
      this.refs = Refs.Number;
    }
  }
  /** ERL の後ろ：比較の記号の次に数が来たら true（ほかは、refs を次の状態にする）。 */
  compareLine(c) {
    const was = this.refs;
    if (c === "=" && was !== Refs.ErlDone) this.refs = Refs.ErlDone;
    else if (c === ">" && was === Refs.Erl) this.refs = Refs.ErlMore;
    else if (c === ">" && was === Refs.ErlLess) this.refs = Refs.ErlDone;
    else if (c === "<" && was === Refs.Erl) this.refs = Refs.ErlLess;
    else {
      this.refs = Refs.None;
      return was !== Refs.Erl && (c === "." || isDigit(c));
    }
    return false;
  }
  /** 行番号として読めれば出して true。 */
  lineAhead() {
    const [digits] = /^[0-9](?: *[0-9])*/.exec(this.s.slice(this.at)),
      rest = this.s.slice(this.at + digits.length).trimStart();
    if (!/^($|[:,']|ELSE)/i.test(rest) && !(this.refs === Refs.Delete && rest[0] === "-")) {
      this.refs = Refs.None;
      return false;
    }
    this.at += digits.length;
    this.lineNumber(Number(digits.replace(/ /g, "")));
    return true;
  }
  /** 飛び先の行番号を出す。 */
  lineNumber(n) {
    if (n > LastLine) throw new BasicError(Fault.IllegalLine);
    this.name = false;
    this.emit(Mark.Line, n >> 8, n & 0xff);
  }
  number() {
    const found = parse(this.s, this.at);
    this.at = found.end;
    return found;
  }
  takeNumber(spaced) {
    this.dropSpace(spaced);
    this.name = false;
    this.emit(Mark.Number, ...toBytes(this.number().num));
  }
  /** 16 進の数字をそのまま出す（DECI の後ろは「.」も、& の後ろは H も）。 @returns {boolean} 出したか。 */
  hexDigits(deci) {
    const from = this.at;
    for (let c = upper(this.s[this.at] ?? ""); c && (isHex(c) || c === (deci ? "." : "H"));) {
      this.char(c);
      c = upper(this.s[this.at] ?? "");
    }
    return this.at > from;
  }
  /** 文字列をそのまま出す。 */
  string() {
    this.name = false;
    const close = this.s.indexOf('"', this.at + 1);
    this.copy(close < 0 ? this.s.length : close + 1);
  }
  copy(end) {
    for (; this.at < end; this.at++) this.emit(this.s.charCodeAt(this.at));
  }
  /** ' の注釈。 */
  note() {
    this.at++;
    this.emit(0x3a, 0x27);
    this.skip(this.rests);
    this.copy(this.s.length);
  }
  /** キーワード。 */
  keyword({ token, length }, spaced) {
    this.at += length;
    this.dropSpace(spaced);
    if (token === T.RESERVED) {
      const number = /^ ?&H([0-9A-F]{2})/i.exec(this.s.slice(this.at));
      if (number) {
        token = parseInt(number[1], 16);
        this.at += number[0].length;
      }
    }
    if (token === T.ELSE) {
      this.emit(0x3a);
      const at = this.ifs.pop();
      if (at !== undefined) this.out[at + 1] = this.out.length - at;
    }
    this.emit(Mark.Keyword, token);
    this.name = this.afterName = false;
    this.afterWord = true;
    this.refs = LineWords.has(token) ? Refs.Number : Refs.None;
    if (token === T.DELETE) this.refs = Refs.Delete;
    else if (token === T.ERL) this.refs = Refs.Erl;
    else if (token === T.DECI) this.refs = Refs.Deci;
    else if (token === T.CHAIN) this.chain = 1;
    else if (token === T.IF) this.skip(this.ifs);
    else if (token === T.ELSE) this.skip(this.rests);
    else if (token === T.REM) {
      this.skip(this.rests);
      if (this.s[this.at] === " ") this.at++;
      this.copy(this.s.length);
    } else if (token === T.DATA) this.data();
  }
  /** DATA の中身：文字列の外の「:」か「'」まで、そのまま。 */
  data() {
    this.afterWord = false;
    if (this.s[this.at] === " ") this.at++;
    while (this.at < this.s.length && this.s[this.at] !== ":" && this.s[this.at] !== "'")
      if (this.s[this.at] === '"') this.string();
      else this.copy(this.at + 1);
  }
}

/**
 * 打った行を中間コードにする。
 * @param {string} line 行（1 文字が本体の 1 バイト）。
 * @param {boolean} numbered 数字で始まれば、行番号として読むか。
 * @returns {{number: number | null, body: number[]}} number：行番号。body：中間コード（終わりの 0Dh はない）。
 * @throws {BasicError}
 */
export function tokenize(line, numbered) {
  const found = numbered && /^ *([0-9]+)/.exec(line);
  if (!found) return { number: null, body: new Maker(line.trimStart()).body() };
  const number = lineNumber(found[1]),
    maker = new Maker(line.slice(found[0].length));
  maker.afterWord = true; // 行番号の後ろの空白は 1 つだけ捨てる
  return { number, body: maker.body() };
}
/** 数字の並び → 行番号。 @param {string} digits */
export function lineNumber(digits) {
  const n = Number(digits);
  if (n < 1 || n > LastLine) throw new BasicError(Fault.IllegalLine);
  return n;
}

// ---- LIST の形 ---------------------------------------------------------------------------------
const Names = new Map(Keywords.map(([name, token]) => [token, name]).reverse());
/** キーワードの名前。機械語が足した命令のように、名前のない番号は「RESERVED &H番号」。 */
const nameOf = token => Names.get(token) ?? `RESERVED &H${token.toString(16).toUpperCase().padStart(2, "0")}`;
const isNameChar = c => /[A-Z0-9!#$]/i.test(c);

/**
 * 数の定数を、打てる形の文字にする。
 * @param {import("./num.js").Num} a
 * @returns {string}
 */
export function constantText(a) {
  const out = numberText(a);
  return a.double && !out.includes("D") ? out + "#" : out;
}

/**
 * 中間コードを LIST の形の文字にする。
 * @param {ArrayLike<number>} body 中間コード。
 * @param {number} [watch] 中間コードの中の位置。
 * @returns {{text: string, column: number}} column：watch の所までに出した文字の数。
 */
export function listing(body, watch = -1) {
  let text = "",
    last = "", // 直前の文字（後ろに空白が要るかを見る）
    column = 0;
  const put = s => {
    text += s;
    last = s.at(-1);
  };
  const separate = () => {
    if (isNameChar(last)) put(" ");
  };
  for (let at = 0; at < body.length;) {
    if (at <= watch) column = text.length;
    const code = body[at];
    if (code === Mark.Keyword) {
      separate();
      put(nameOf(body[at + 1]));
      at += 2;
      last = "A";
      if (at < body.length) put(" ");
    } else if (code === Mark.Number) {
      separate();
      put(constantText(fromBytes(i => body[at + 1 + i])));
      at += body[at + 1] & 1 ? 13 : 8;
      last = "";
    } else if (code === Mark.Line) {
      put(String((body[at + 1] << 8) | body[at + 2]));
      at += 3;
      last = "";
    } else if (code === Mark.Skip) at += 2;
    else if (code === Mark.Label) at += 3;
    else if (code === 0x3a && (body[at + 1] === 0x27 || (body[at + 1] === Mark.Keyword && body[at + 2] === T.ELSE))) {
      at++;
      if (body[at] !== 0x27) continue;
      put("'");
      at++;
    } else if (code === 0x22) {
      let end = at + 1;
      while (end < body.length && body[end] !== 0x22) end++;
      put(textOf(Array.prototype.slice.call(body, at, end + 1)));
      at = end + 1;
      last = "";
    } else {
      const c = String.fromCharCode(code),
        sign = "#$!".includes(c) && !/[A-Z0-9]/i.test(last); // 名前の後ろでない # や $ は印（PRINT #1、INPUT $1）
      put(c);
      if (sign) last = "";
      at++;
    }
  }
  if (watch >= body.length) column = text.length;
  return { text, column };
}

/**
 * 中間コードの中の要素を順に取り出す。
 * @param {ArrayLike<number>} body
 * @yields {{code: number, at: number, size: number, token: number}} token：キーワードの番号（ほかは -1）。
 */
export function* elements(body, from = 0, end = body.length) {
  for (let at = from; at < end;) {
    const code = body[at];
    let size = 1,
      token = -1;
    if (code === Mark.Keyword) {
      size = 2;
      token = body[at + 1];
    } else if (code === Mark.Number) size = body[at + 1] & 1 ? 13 : 8;
    else if (code === Mark.Line || code === Mark.Label) size = 3;
    else if (code === Mark.Skip) size = 2;
    else if (code === 0x22) {
      let close = at + 1;
      while (close < end && body[close] !== 0x22) close++;
      size = close + 1 - at;
    } else if (code < 4) size = 3; // 純正の RUN が書き換えた飛び先
    yield { code, at, size, token };
    at += size;
    if (token === T.REM || code === 0x27) return; // 注釈は終わりまで文字
    if (token === T.DATA) {
      for (let quoted = false; at < end && (quoted || (body[at] !== 0x3a && body[at] !== Mark.End)); at++)
        if (body[at] === 0x22) quoted = !quoted;
    }
  }
}
