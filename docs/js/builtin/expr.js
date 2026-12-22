// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の式：中間コードを読みながら計算する。
//
// 優先順位は、かっこ、関数と NOT、^ と ROT（右から）、符号、* /、+ −、比較、AND OR XOR。値は Num か文字列で、
// HEX の付いた数だけは、表示を 16 進にする印（hex）を持つ。計算にかかる時間は basic.cost にためる。
import { BasicError, Fault, syntax } from "./errors.js";
import { R, ms } from "./cpu.js";
import * as math from "./math.js";
import {
  Num,
  absolute,
  add,
  compare,
  cutOff,
  divide,
  floor,
  fromBytes,
  fromInt,
  hexText,
  multiply,
  negate,
  normal,
  parse,
  round,
  subtract,
  text as numberText,
  to40,
  toDouble,
  toInt,
  toSingle,
  zero,
} from "./num.js";
import { roundToFormat } from "./print.js";
import { Mark, T, tokenize } from "./tokenizer.js";
import { MostText, Type } from "./vars.js";

/** 角度の単位がある番地。 */
export const AngleUnit = 0xbfc5c;
const Blank = 0x20,
  Open = 0x28,
  Close = 0x29,
  Comma = 0x2c,
  Sharp = 0x23,
  Dollar = 0x24;
/** かっこを重ねられる数。 */
const MostNesting = 42;
const True = fromInt(-1);
const truth = v => (v ? True : zero());

/** 実機で測った時間（ミリ秒）。 */
const Time = {
  constant: 0.17,
  variable: 0.9,
  element: 3.9,
  add: 0.36,
  multiply: 1.24,
  divide: 4.16,
  compare: 0.5,
  compareText: 1.1,
};
Object.assign(Time, { addDouble: 1, multiplyDouble: 7.4, divideDouble: 9.1 });
/** 倍精度の関数が、単精度より余分にかかる割合。 */
const DoubleMore = 1.15;
const FunctionTime = new Map(
  Object.entries({
    ...{ INT: 0.76, ABS: 0.31, SGN: 0.39, PI: 0.47, RND: 5.7, SQR: 9.2, SIN: 31, COS: 31, TAN: 16, ASN: 27, ACS: 32 },
    ...{ ATN: 21, LN: 23, LOG: 18, EXP: 16, TEN: 18, NOT: 1.7, AND: 1.8, OR: 1.8, XOR: 1.8, PEEK: 6, POINT: 3.1 },
    ...{ LEN: 2, ASC: 2, VAL: 4, CHR$: 0.7, STR$: 2.45, MID$: 2.8, LEFT$: 2, RIGHT$: 1.85, HEX$: 15, INKEY$: 0.9 },
    ...{
      FRE: 9.8,
      HSN: 26.1,
      HCS: 26.1,
      HTN: 26.9,
      AHS: 31.3,
      AHC: 27.2,
      AHT: 29.9,
      SQU: 1.9,
      CUB: 3.4,
      CUR: 38,
      RCP: 4.55,
      ROT: 29.4,
    },
    ...{
      FACT: 2.3,
      NCR: 9.4,
      NPR: 6.6,
      DEG: 7.2,
      DMS: 4.3,
      POL: 30.4,
      REC: 69,
      HEX: 15.4,
      DECI: 3.9,
      MDF: 0.4,
      EVAL: 10,
      KEY$: 3,
    },
    ...{ ERN: 1.5, ERL: 1.5, EOF: 8.3, LOF: 3, LOC: 3, DSKF: 53 },
  }).map(([name, time]) => [T[name], ms(time)]),
);

/** キーを待たないと計算できない（INPUT$）という合図。count：待つ文字の数。 */
export class NeedKeys extends Error {
  /** @param {number} count */
  constructor(count) {
    super("need keys");
    this.count = count;
  }
}

/** 16 進で表示する印のある数。 */
export const asHex = a => Object.assign(new Num(a.neg, a.e, a.m, a.double), { hex: true });

/** 16 進の数字の並び → 数（10 桁までの 2 の補数）。 */
function fromHex(digits) {
  digits = digits.replace(/^0+/, "");
  if (digits.length > 10) throw new BasicError(Fault.Overflow);
  const v = BigInt.asIntN(40, BigInt("0x" + (digits || "0")));
  if (v > 9999999999n || v < -9999999999n) throw new BasicError(Fault.Overflow);
  return normal(v < 0n, v < 0n ? -v : v, 0, false);
}

/**
 * 文字の並びを数として読む（VAL、READ）。
 * @param {string} s
 * @returns {{num: Num, end: number}} end：読んだ所の次。
 */
export function readNumber(s) {
  let at = 0,
    neg = false;
  const skip = () => {
    while (s[at] === " ") at++;
  };
  for (skip(); s[at] === "-" || s[at] === "+"; at++, skip()) if (s[at] === "-") neg = !neg;
  if (s[at] === "&") {
    const [all, digits] = /^&H?([0-9A-F]*)/i.exec(s.slice(at));
    const num = fromHex(digits);
    return { num: neg ? negate(num) : num, end: at + all.length };
  }
  const found = parse(s, at);
  if (!found) return { num: zero(), end: at };
  return { num: neg ? negate(found.num) : found.num, end: found.end };
}

/** 数 1 つを受け取り、角度の単位によらない関数。 */
const Plain = new Map(
  Object.entries({
    TEN: math.tenTo,
    RCP: a => divide(fromInt(1), a),
    SQU: a => multiply(a, a),
    CUB: a => multiply(multiply(a, a), a),
    CUR: math.cur,
    HSN: math.hsn,
    HCS: math.hcs,
    HTN: math.htn,
    AHS: math.ahs,
    AHC: math.ahc,
    AHT: math.aht,
    FACT: math.fact,
    LN: math.ln_,
    LOG: math.log,
    EXP: math.exp_,
    SQR: math.sqr,
    INT: floor,
    ABS: absolute,
    SGN: a => (a.zero ? a : a.double ? toDouble(fromInt(a.neg ? -1 : 1)) : fromInt(a.neg ? -1 : 1)),
    DEG: math.deg,
    DMS: math.dms,
  }).map(([name, f]) => [T[name], f]),
);
/** 角度の関数。 */
const Angular = new Map(
  Object.entries({ SIN: math.sin, COS: math.cos, TAN: math.tan, ASN: math.asn, ACS: math.acs, ATN: math.atn }).map(
    ([name, f]) => [T[name], f],
  ),
);

/** 式を計算するもの。位置は basic.pos。 */
export class Expressions {
  /** @param {import("./basic.js").Basic} basic */
  constructor(basic) {
    this.basic = basic;
    this.m = basic.m;
    /** EVAL の中では、中間コードの並び（ふだんは null で、メモリから読む）。 */
    this.source = null;
    this.seed = 0x1ca52f35;
    /** 重なっているかっこの数。 */
    this.nesting = 0;
    /** 角度の単位がある番地。 */
    this.angleAt = AngleUnit;
  }
  // ---- 中間コードを読む ------------------------------------------------------------------------
  /** 位置 at の 1 バイト。 */
  byte(at) {
    return this.source ? (this.source[at] ?? Mark.End) : this.m.r8(at);
  }
  /** 空白を飛ばして、次の 1 バイトを見る。 @returns {number} */
  peek() {
    const { basic } = this;
    let c = this.byte(basic.pos);
    while (c === Blank) c = this.byte(++basic.pos);
    return c;
  }
  /** 次が c なら進んで true。 @param {number} c */
  accept(c) {
    if (this.peek() !== c) return false;
    this.basic.pos++;
    return true;
  }
  /** 次が c でなければ Syntax error。 */
  expect(c) {
    if (!this.accept(c)) syntax();
  }
  /** 次がキーワード token なら進んで true。 @param {number} token */
  word(token) {
    if (this.peek() !== Mark.Keyword || this.byte(this.basic.pos + 1) !== token) return false;
    this.basic.pos += 2;
    return true;
  }
  /** 次がキーワード token か（進まない）。 */
  atWord(token) {
    return this.peek() === Mark.Keyword && this.byte(this.basic.pos + 1) === token;
  }

  // ---- 値の形をそろえる ------------------------------------------------------------------------
  /** 数の式。 @returns {Num} */
  number() {
    return this.plain(this.logic());
  }
  /** 文字列の式。 @returns {string} */
  string() {
    const v = this.logic();
    if (typeof v !== "string") throw new BasicError(Fault.Type);
    return v;
  }
  /**
   * 整数の式（小数は切り捨て）。
   * @param {number} low @param {number} high 範囲。
   * @param {number} [fault] 範囲の外のときのエラー。
   */
  integer(low, high, fault) {
    return toInt(this.number(), low, high, fault);
  }
  /** 番地の式。 */
  address() {
    return this.integer(-0x800000, 0x7fffff) & 0xfffff;
  }
  /** 数であることを確かめ、16 進の印を消す。 @returns {Num} */
  plain(v) {
    if (typeof v === "string") throw new BasicError(Fault.Type);
    return v.hex ? new Num(v.neg, v.e, v.m, v.double) : v;
  }

  // ---- 優先順位 --------------------------------------------------------------------------------
  /** 式 1 つ。 @returns {Num | string} */
  logic() {
    let left = this.comparison();
    for (;;) {
      if (this.peek() !== Mark.Keyword) return left;
      const token = this.byte(this.basic.pos + 1);
      if (token !== T.AND && token !== T.OR && token !== T.XOR) return left;
      this.basic.pos += 2;
      const bits = v => toInt(this.plain(v), -32768, 32767),
        a = bits(left),
        b = bits(this.comparison());
      this.charge(token);
      left = fromInt(token === T.AND ? a & b : token === T.OR ? a | b : a ^ b);
    }
  }
  /** 比較。 */
  comparison() {
    let left = this.sum();
    for (;;) {
      // 記号を 2 つまで読む（<=、=<、<> など）
      let less = false,
        equal = false,
        more = false;
      for (let n = 0; n < 2; n++) {
        const c = this.peek();
        if (c === 0x3c && !less) less = true;
        else if (c === 0x3d && !equal) equal = true;
        else if (c === 0x3e && !more) more = true;
        else break;
        this.basic.pos++;
      }
      if (!less && !equal && !more) return left;
      const right = this.sum();
      if (typeof left !== typeof right) throw new BasicError(Fault.Type);
      const order =
        typeof left === "string"
          ? left < right
            ? -1
            : left > right
              ? 1
              : 0
          : compare(this.plain(left), this.plain(right));
      this.basic.cost += ms(typeof left === "string" ? Time.compareText : Time.compare);
      left = this.widen(truth(order < 0 ? less : order > 0 ? more : equal));
    }
  }
  /** 足し算、引き算、文字列のつなぎ。 */
  sum() {
    let left = this.term();
    for (;;) {
      const c = this.peek();
      if (c !== 0x2b && c !== 0x2d) return left;
      this.basic.pos++;
      const right = this.term();
      if (c === 0x2b && typeof left === "string" && typeof right === "string") {
        left += right;
        if (left.length > MostText) throw new BasicError(Fault.StringTooLong);
        this.basic.cost += ms(1.5);
      } else {
        left = (c === 0x2b ? add : subtract)(this.plain(left), this.plain(right));
        this.basic.cost += ms(left.double ? Time.addDouble : Time.add);
      }
    }
  }
  /** 掛け算、割り算。 */
  term() {
    let left = this.signed();
    for (;;) {
      const c = this.peek();
      if (c !== 0x2a && c !== 0x2f) return left;
      this.basic.pos++;
      const right = this.plain(this.signed());
      left = (c === 0x2a ? multiply : divide)(this.plain(left), right);
      const times = c === 0x2a ? [Time.multiply, Time.multiplyDouble] : [Time.divide, Time.divideDouble];
      this.basic.cost += ms(times[+left.double]);
    }
  }
  /** 符号。 */
  signed() {
    const c = this.peek();
    if (c !== 0x2b && c !== 0x2d) return this.power();
    this.basic.pos++;
    const v = this.signed();
    if (typeof v === "string") syntax();
    if (c === 0x2b) return v;
    return v.hex ? asHex(negate(v)) : negate(v);
  }
  /** 累乗と、根（ROT）。 */
  power() {
    const base = this.value();
    if (this.accept(0x5e)) {
      const exponent = this.plain(this.signed());
      const v = math.power(this.plain(base), exponent);
      this.basic.cost += ms(v.double ? 71 : 24);
      return v;
    }
    if (this.word(T.ROT)) {
      const degree = this.plain(this.signed());
      this.charge(T.ROT);
      return math.root(this.plain(base), degree);
    }
    return base;
  }
  /** 関数の時間を数える。 */
  charge(token) {
    this.basic.cost += FunctionTime.get(token) ?? ms(2);
  }

  // ---- 値 --------------------------------------------------------------------------------------
  /** 値 1 つ：定数、変数、かっこ、関数。 */
  value() {
    const { basic } = this,
      c = this.peek();
    if (c === Mark.Number) {
      const at = basic.pos + 1,
        double = this.byte(at) & 1;
      basic.pos = at + (double ? 12 : 7);
      basic.cost += ms(Time.constant);
      return this.widen(fromBytes(i => this.byte(at + i)));
    }
    if (c >= 0x41 && c <= 0x5a) return this.widen(basic.vars.get(this.variable(false)));
    if (c === Mark.Keyword) {
      const token = this.byte(basic.pos + 1);
      basic.pos += 2;
      this.charge(token);
      const v = this.call(token);
      if (v.double) basic.cost += (FunctionTime.get(token) ?? 0) * (token === T.SQR ? 0.6 : DoubleMore);
      return this.widen(v);
    }
    if (c === Open) {
      if (this.nesting >= MostNesting) throw new BasicError(Fault.Buffer);
      basic.pos++;
      this.nesting++;
      basic.cost += ms(0.9);
      try {
        const v = this.logic();
        this.expect(Close);
        return v;
      } finally {
        this.nesting--;
      }
    }
    if (c === 0x22) {
      let at = basic.pos + 1,
        text = "";
      for (let b = this.byte(at); b !== 0x22 && b !== Mark.End; b = this.byte(++at)) text += String.fromCharCode(b);
      basic.pos = this.byte(at) === 0x22 ? at + 1 : at;
      return text;
    }
    if (c === 0x26) {
      basic.pos++;
      if (this.byte(basic.pos) === 0x48) basic.pos++;
      return this.widen(fromHex(this.hexDigits()));
    }
    if (c === Mark.Line) {
      const v = fromInt((this.byte(basic.pos + 1) << 8) | this.byte(basic.pos + 2));
      basic.pos += 3;
      return v;
    }
    return syntax();
  }
  /** DBL の表示が出ている間は、値を倍精度にする。 */
  widen(v) {
    return this.basic.allDouble && typeof v !== "string" && !v.hex ? toDouble(v) : v;
  }
  /** 16 進の数字の並び。 @param {number} [most] 先頭の 0 を除いて読む数の上限。 */
  hexDigits(most = Infinity) {
    let digits = "";
    while (digits.replace(/^0+/, "").length < most) {
      const c = String.fromCharCode(this.byte(this.basic.pos));
      if (!/[0-9A-F]/.test(c)) return digits;
      digits += c;
      this.basic.pos++;
    }
    return digits;
  }
  /** 名前 → {key, type}。key は印付き（単精度は印なし）。 @returns {{key: string, type: number}} */
  name() {
    const { basic } = this;
    let c = this.peek(),
      name = "";
    if (c < 0x41 || c > 0x5a) syntax();
    while ((c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39)) {
      if (name.length < 40) name += String.fromCharCode(c);
      c = this.byte(++basic.pos);
    }
    let type = basic.vars.types[name.charCodeAt(0) - 0x41];
    if (c === Dollar || c === Sharp || c === 0x21) {
      basic.pos++;
      type = c === Dollar ? Type.String : c === Sharp ? Type.Double : Type.Single;
    }
    return { key: name + ["", "#", "$"][type], type };
  }
  /** 変数か配列の要素の場所。 @param {boolean} forStore 代入するためか。 @returns {import("./vars.js").Place} */
  variable(forStore) {
    const { basic } = this,
      { key, type } = this.name();
    if (this.byte(basic.pos) !== Open) {
      basic.cost += ms((forStore ? 0 : Time.variable) + 0.1 * (key.length - 1));
      return { key, type, index: -1 };
    }
    const { pos } = basic;
    basic.pos++;
    const indices = this.indices();
    basic.cost += ms(forStore ? 1.7 + 1.3 * (indices.length - 1) : Time.element + 3 * (indices.length - 1));
    if (!basic.vars.arrays.has(key)) basic.pos = pos - 1; // 呼び戻すと、名前の終わりにカーソルが来る
    return basic.vars.element(key, indices);
  }
  /** 変数の名前と添字を読み飛ばす（配列がなくてもよい）。 */
  variablePeek() {
    this.name();
    if (this.byte(this.basic.pos) !== Open) return;
    this.basic.pos++;
    this.indices();
  }
  /** 「(」の後ろの添字の並びと「)」。 @returns {number[]} */
  indices() {
    const list = [];
    do list.push(this.integer(0, 65535));
    while (this.accept(Comma));
    this.expect(Close);
    return list;
  }

  // ---- 関数 ------------------------------------------------------------------------------------
  /** 関数の引数：符号と、値 1 つ。 */
  argument() {
    const c = this.peek();
    if (c !== 0x2b && c !== 0x2d) return this.value();
    this.basic.pos++;
    const v = this.plain(this.argument());
    return c === 0x2d ? negate(v) : v;
  }
  numberArgument() {
    return this.plain(this.argument());
  }
  stringArgument() {
    const v = this.argument();
    if (typeof v !== "string") throw new BasicError(Fault.Type);
    return v;
  }
  /** 「(数,数)」。 */
  pair() {
    this.expect(Open);
    const a = this.number();
    this.expect(Comma);
    const b = this.number();
    this.expect(Close);
    return [a, b];
  }
  /** 角度の単位。 */
  get unit() {
    return this.m.r8(this.angleAt);
  }
  /** 関数 1 つ。 @param {number} token */
  call(token) {
    const { basic, m } = this,
      plain = Plain.get(token);
    if (plain) return plain(this.numberArgument());
    const angular = Angular.get(token);
    if (angular) return angular(this.numberArgument(), this.unit);
    switch (token) {
      case T.PI: {
        if (this.byte(basic.pos) !== Sharp) return math.pi(basic.allDouble);
        basic.pos++;
        return math.pi(true);
      }
      case T.NOT:
        return fromInt(~toInt(this.numberArgument(), -32768, 32767));
      case T.RND:
        return this.random(toSingle(this.numberArgument()));
      case T.PEEK:
        return fromInt(this.readMemory(toInt(this.numberArgument(), -0x800000, 0x7fffff) & 0xfffff));
      case T.POINT: {
        const [x, y] = this.pair().map(v => toInt(v, -32768, 32767));
        return fromInt(m.screen.point(x, y));
      }
      case T.FRE:
        this.argument();
        return fromInt(m.blocks.free());
      case T.ERN:
        return fromInt(basic.lastError.number);
      case T.ERL:
        return fromInt(basic.lastError.line);
      case T.HEX: {
        const v = this.numberArgument();
        if (!math.isInteger(v)) throw new BasicError(Fault.IllegalCall);
        to40(v);
        return asHex(v);
      }
      case T.DECI:
        this.peek();
        return fromHex(this.hexDigits(10));
      case T.NCR:
        return math.ncr(...this.pair());
      case T.NPR:
        return math.npr(...this.pair());
      case T.POL:
      case T.REC:
        return this.coordinates(token);
      case T.MDF:
        return this.mdf();
      case T.EVAL:
        return this.evaluateText(this.stringArgument());
      case T.EOF:
      case T.LOF:
      case T.LOC:
        this.accept(Sharp);
        return fromInt(m.files.status(token, toInt(this.numberArgument(), 0, 255)));
      case T.DSKF:
        return fromInt(m.files.space(this.argument()));
      default:
        return this.textCall(token);
    }
  }
  /** 文字列を受け取るか返す関数。 */
  textCall(token) {
    const { basic, m } = this;
    switch (token) {
      case T.ASC: {
        const s = this.stringArgument();
        return fromInt(s ? s.charCodeAt(0) : 0);
      }
      case T.LEN:
        return fromInt(this.stringArgument().length);
      case T.VAL:
        return readNumber(this.stringArgument()).num;
      case T.CHR$:
        return String.fromCharCode(toInt(this.numberArgument(), 0, 255));
      case T.STR$: {
        const v = this.numberArgument();
        return (v.neg ? "" : " ") + numberText(cutOff(v));
      }
      case T.HEX$:
        return hexText(floor(this.numberArgument()));
      case T.INKEY$: {
        const code = m.keys.inkey();
        m.keys.events = []; // ためたキーは捨てる
        m.keys.feed = [];
        return code ? String.fromCharCode(code) : "";
      }
      case T.LEFT$:
      case T.RIGHT$: {
        this.expect(Open);
        const s = this.string();
        this.expect(Comma);
        const n = this.integer(0, 254);
        this.expect(Close);
        return token === T.LEFT$ ? s.slice(0, n) : s.slice(Math.max(0, s.length - n));
      }
      case T.MID$: {
        this.expect(Open);
        const s = this.string();
        this.expect(Comma);
        const from = this.integer(0, 254);
        this.expect(Comma);
        const n = this.integer(0, 254);
        this.expect(Close);
        if (from === 0) throw new BasicError(Fault.IllegalCall);
        return s.substr(from - 1, n);
      }
      case T.KEY:
        this.dollar();
        return basic.keyText(toInt(this.numberArgument(), 1, 10, Fault.IllegalCall));
      case T.INPUT:
        this.dollar();
        return this.inputText();
      case T.BTEXT$:
      case T.BDATA$: {
        const name = token === T.BTEXT$ ? m.blocks.textName : m.blocks.dataName;
        return `S1:${name.slice(0, 8)}.${name.slice(8)}`;
      }
      default:
        return syntax();
    }
  }
  /** KEY$、INPUT$ の $。 */
  dollar() {
    this.expect(Dollar);
  }
  /** INPUT$(文字数[,#ファイル])、INPUT$ 文字数。 */
  inputText() {
    const { basic } = this,
      paren = this.accept(Open),
      count = paren ? this.integer(0, 255) : toInt(this.numberArgument(), 0, 255);
    if (paren && this.accept(Comma)) {
      this.accept(Sharp);
      const file = this.integer(0, 255);
      this.expect(Close);
      return this.m.files.readText(file, count);
    }
    if (paren) this.expect(Close);
    if (count === 0) return "";
    if (basic.typed.length <= basic.typedAt) throw new NeedKeys(count);
    return basic.typed[basic.typedAt++];
  }
  /** メモリか I/O を読む。 */
  readMemory(a) {
    if (a >= 0x10000) return this.m.r8(a);
    this.basic.cost -= ms(3.8);
    return this.m.portRead(a);
  }
  /** POL、REC：答えは変数 Y と Z にも入る。 */
  coordinates(token) {
    const { vars } = this.basic,
      [a, b] = this.pair(),
      put = (key, v) => vars.set({ key, type: Type.Single, index: -1 }, v);
    if (token === T.POL) {
      const { r, angle } = math.pol(a, b, this.unit);
      put("Y", r);
      put("Z", angle);
      return r.double ? toSingle(r) : r;
    }
    const { x, y } = math.rec(a, b, this.unit);
    put("Y", x.double ? x : cutOff(x));
    put("Z", y);
    return x.double ? toSingle(x) : x;
  }
  /** MDF 値 か MDF (値,しきい値)：USING の書式の桁で丸める。 */
  mdf() {
    let v,
      threshold = 4;
    if (this.accept(Open)) {
      v = this.number();
      if (this.accept(Comma)) threshold = this.integer(0, 9, Fault.IllegalCall);
      this.expect(Close);
    } else v = this.numberArgument();
    return roundToFormat(v, this.basic.using.number, threshold);
  }
  /** EVAL：文字列を式として計算する。 @param {string} text */
  evaluateText(text) {
    const { basic } = this,
      { source } = this,
      { pos } = basic;
    if (basic.depth > 20) throw new BasicError(Fault.Buffer);
    this.source = tokenize(text, false).body;
    basic.pos = 0;
    basic.depth++;
    try {
      const v = this.logic();
      if (this.peek() !== Mark.End) syntax();
      return v;
    } finally {
      basic.depth--;
      this.source = source;
      basic.pos = pos;
    }
  }
  /**
   * RND x：0 < x < 1 なら 0〜1 の実数、1 以上なら 1〜x の整数。負なら x の桁で種を決め（-1 と -0.1 は同じ）、0〜1 の実数
   * （続く値も毎回同じになる）。
   * @param {Num} x
   */
  random(x) {
    if (x.neg) {
      let digits = x.m;
      while (digits % 10n === 0n) digits /= 10n;
      this.seed = Number(BigInt.asIntN(32, digits * 0x9e3779b1n)) || 1;
      x = zero();
    }
    let s = this.seed || 0x1ca52f35;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s;
    const share = round(divide(normal(false, BigInt(s >>> 0), 0, false), normal(false, 1n << 32n, 0, false)));
    if (!x.zero && x.e < 0) return share.zero ? normal(false, 1n, -10, false) : share;
    if (x.zero) return share;
    const most = negate(floor(negate(x)));
    return add(floor(multiply(share, most)), fromInt(1));
  }
  /** 乱数の初めを変える（RANDOMIZE）。 */
  randomize() {
    this.seed = (this.seed ^ Math.imul(this.m.cycles | 1, 0x9e3779b1) ^ this.m.reg(R.BA)) | 0;
  }
}
