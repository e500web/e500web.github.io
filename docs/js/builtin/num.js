// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の数：10 進の桁で持ち、実機と同じ桁数で切り捨て・丸めをする。
//
// 単精度は 14 桁、倍精度は 24 桁で計算し、変数に入れるときに 10 桁、20 桁へ丸める。四則の結果の端の 6 桁には
// 決まりがあり（trim）、1/3*3 が 1 になる。
import { BasicError, Fault } from "./errors.js";

const SingleDigits = 14,
  DoubleDigits = 24,
  /** 変数に入れるときに落とす桁（14 → 10、24 → 20）。 */
  StoreCut = 4;
const MostExponent = 99;

const powers = [1n];
/** 10 の n 乗。 @param {number} n @returns {bigint} */
export function ten(n) {
  while (powers.length <= n) powers.push(powers.at(-1) * 10n);
  return powers[n];
}

/**
 * 数。値は ±m × 10^(e − 桁数 + 1)。m は桁数ちょうど（0 なら 0n、e も 0）。
 */
export class Num {
  /**
   * @param {boolean} neg 負か。
   * @param {number} e 指数（先頭の桁の位）。
   * @param {bigint} m 仮数（単精度 14 桁、倍精度 24 桁の整数）。
   * @param {boolean} double 倍精度か。
   */
  constructor(neg, e, m, double) {
    this.neg = neg;
    this.e = e;
    this.m = m;
    this.double = double;
  }
  /** 0 か。 */
  get zero() {
    return this.m === 0n;
  }
  /** 仮数の桁数。 */
  get digits() {
    return this.double ? DoubleDigits : SingleDigits;
  }
}

/** 0。 @param {boolean} [double=false] @returns {Num} */
export const zero = (double = false) => new Num(false, 0, 0n, double);

/**
 * m × 10^scale を、桁数に合わせて（余りは切り捨て）数にする。
 * @param {boolean} neg
 * @param {bigint} m 0 以上。
 * @param {number} scale
 * @param {boolean} double
 * @returns {Num}
 * @throws {BasicError} 大きすぎるとき（Overflow）。
 */
export function normal(neg, m, scale, double) {
  if (m === 0n) return zero(double);
  const want = double ? DoubleDigits : SingleDigits,
    length = m.toString().length,
    e = length - 1 + scale;
  if (length > want) m /= ten(length - want);
  else if (length < want) m *= ten(want - length);
  if (e > MostExponent) throw new BasicError(Fault.Overflow);
  if (e < -MostExponent) return zero(double);
  return new Num(neg, e, m, double);
}

/** 整数 → 単精度。 @param {number} n @returns {Num} */
export const fromInt = n => normal(n < 0, BigInt(Math.abs(n)), 0, false);

/** 倍精度にする（足りない桁は 0）。 @param {Num} a @returns {Num} */
export const toDouble = a => (a.double ? a : new Num(a.neg, a.e, a.m * ten(DoubleDigits - SingleDigits), true));

/** 符号を変える。 @param {Num} a @returns {Num} */
export const negate = a => (a.zero ? a : new Num(!a.neg, a.e, a.m, a.double));
/** 絶対値。 @param {Num} a @returns {Num} */
export const absolute = a => new Num(false, a.e, a.m, a.double);

/** 両方の精度を、高いほうにそろえる。 */
const match = (a, b) => (a.double === b.double ? [a, b] : [toDouble(a), toDouble(b)]);

/** 仮数を 1 つ上の桁へ繰り上げたあとの数。 */
function carried(neg, e, m, double) {
  if (m >= ten(double ? DoubleDigits : SingleDigits)) {
    m /= 10n;
    e++;
  }
  if (e > MostExponent) throw new BasicError(Fault.Overflow);
  return new Num(neg, e, m, double);
}

/**
 * 結果の端の決まり：終わりの 6 桁の上 3 桁が 000 なら下 3 桁を捨て、999 なら繰り上げる。
 * @param {Num} a
 * @param {{zeros?: boolean, nines?: boolean}} [which] 片方だけ働かせるとき。
 * @returns {Num}
 */
export function trim(a, { zeros = true, nines = true } = {}) {
  const middle = (a.m / 1000n) % 1000n;
  if (zeros && middle === 0n) return a.m % 1000n ? new Num(a.neg, a.e, (a.m / 1000n) * 1000n, a.double) : a;
  if (nines && middle === 999n) return carried(a.neg, a.e, (a.m / 1000000n + 1n) * 1000000n, a.double);
  return a;
}

/** 足し算。 @param {Num} a @param {Num} b @returns {Num} */
export function add(a, b) {
  [a, b] = match(a, b);
  if (a.zero) return b;
  if (b.zero) return a;
  if (b.e > a.e || (b.e === a.e && b.m > a.m)) [a, b] = [b, a];
  const gap = a.e - b.e,
    small = gap >= a.digits ? 0n : b.m / ten(gap);
  if (a.neg === b.neg) return trim(carried(a.neg, a.e, a.m + small, a.double));
  let m = a.m - small;
  if ((m / 1000n) % 1000n === 0n) m = (m / 1000n) * 1000n;
  return trim(normal(a.neg, m, a.e - a.digits + 1, a.double), { zeros: false });
}
/** 引き算。 @param {Num} a @param {Num} b @returns {Num} */
export const subtract = (a, b) => add(a, negate(b));

/** 掛け算。 @param {Num} a @param {Num} b @returns {Num} */
export function multiply(a, b) {
  [a, b] = match(a, b);
  return trim(normal(a.neg !== b.neg, a.m * b.m, a.e + b.e - 2 * (a.digits - 1), a.double));
}

/** 割り算。 @param {Num} a @param {Num} b @returns {Num} @throws {BasicError} 0 で割るとき。 */
export function divide(a, b) {
  [a, b] = match(a, b);
  if (b.zero) throw new BasicError(Fault.DivisionByZero);
  if (a.zero) return a;
  const d = a.digits;
  return trim(normal(a.neg !== b.neg, (a.m * ten(d - 1)) / b.m, a.e - b.e - (d - 1), a.double));
}

/** 10 桁（倍精度は 20 桁）に四捨五入する（変数に入れるとき、比べるとき、表示するとき）。 @param {Num} a */
export function round(a) {
  const cut = ten(StoreCut);
  return a.m % cut ? carried(a.neg, a.e, ((a.m + cut / 2n) / cut) * cut, a.double) : a;
}
/** 10 桁（倍精度は 20 桁）に切り捨てる（STR$）。 @param {Num} a */
export const cutOff = a => new Num(a.neg, a.e, (a.m / ten(StoreCut)) * ten(StoreCut), a.double);

/** 単精度の変数に入れる形。 @param {Num} a @returns {Num} */
export function toSingle(a) {
  if (!a.double) return round(a);
  const cut = ten(DoubleDigits - SingleDigits + StoreCut);
  if (a.zero) return zero();
  const m = ((a.m + cut / 2n) / cut) * ten(StoreCut);
  return carried(a.neg, a.e, m, false);
}

/** 比べる。 @param {Num} a @param {Num} b @returns {number} −1、0、1。 */
export function compare(a, b) {
  [a, b] = match(round(a), round(b));
  [a, b] = [round(a), round(b)];
  const sign = x => (x.zero ? 0 : x.neg ? -1 : 1);
  if (sign(a) !== sign(b)) return Math.sign(sign(a) - sign(b));
  if (a.zero) return 0;
  const size = a.e !== b.e ? a.e - b.e : a.m > b.m ? 1 : a.m < b.m ? -1 : 0;
  return Math.sign(size) * sign(a);
}

/** 整数部だけにする（0 の方向へ）。 @param {Num} a @returns {Num} */
export function truncate(a) {
  if (a.e < 0) return zero(a.double);
  const cut = a.digits - 1 - a.e;
  return cut <= 0 ? a : new Num(a.neg, a.e, (a.m / ten(cut)) * ten(cut), a.double);
}
/** INT：小さいほうの整数。 @param {Num} a @returns {Num} */
export function floor(a) {
  const whole = truncate(a);
  if (!a.neg || (whole.e === a.e && whole.m === a.m)) return whole;
  return add(whole, fromInt(-1));
}

/** 整数部を bigint にする（0 の方向へ切り捨て）。 @param {Num} a @returns {bigint} */
export function toBig(a) {
  if (a.e < 0) return 0n;
  const cut = a.digits - 1 - a.e,
    v = cut >= 0 ? a.m / ten(cut) : a.m * ten(-cut);
  return a.neg ? -v : v;
}
/**
 * 整数にする（0 の方向へ切り捨て）。
 * @param {Num} a
 * @param {number} low @param {number} high 範囲。
 * @param {number} [fault] 範囲の外のときのエラー。
 * @returns {number}
 */
export function toInt(a, low, high, fault = Fault.OutOfRange) {
  const v = toBig(a);
  if (v < BigInt(low) || v > BigInt(high)) throw new BasicError(fault);
  return Number(v);
}
/** およその値。 @param {Num} a @returns {number} */
export const toNumber = a => Number(`${a.neg ? "-" : ""}${a.m}e${a.e - a.digits + 1}`);

// ---- メモリの形 --------------------------------------------------------------------------------
const Negative = 8,
  DoubleMark = 1;
/** 数 → メモリの形（単精度 7 バイト、倍精度 12 バイト）。10 桁、20 桁に丸めてある数を渡す。 */
export function toBytes(a) {
  const digits = a.zero ? "" : (a.m / ten(StoreCut)).toString(),
    text = digits.padStart(a.double ? 20 : 10, "0");
  return [
    (a.neg ? Negative : 0) | (a.double ? DoubleMark : 0),
    a.e & 0xff,
    ...text.match(/../g).map(pair => parseInt(pair, 16)),
  ];
}
/**
 * メモリの形 → 数。
 * @param {(i: number) => number} byte i バイト目を返す関数。
 * @returns {Num}
 */
export function fromBytes(byte) {
  const mark = byte(0),
    double = (mark & DoubleMark) !== 0;
  let m = 0n;
  for (let i = 2; i < (double ? 12 : 7); i++) {
    const b = byte(i);
    m = m * 100n + BigInt((b >> 4) * 10 + (b & 15));
  }
  if (m === 0n) return zero(double);
  const e = (byte(1) << 24) >> 24;
  return normal((mark & Negative) !== 0, m, e - (double ? 19 : 9), double);
}

// ---- 文字 --------------------------------------------------------------------------------------
/** 後ろの 0 を除いた仮数の桁。 */
const significant = a => a.m.toString().replace(/0+$/, "") || "0";

/**
 * 数を文字にする（符号は「-」だけ）。
 * @param {Num} a 10 桁（20 桁）にした数。
 * @param {number} [most] 指数表示の仮数の桁の上限（切り捨て）。
 * @returns {string}
 */
export function text(a, most) {
  if (a.zero) return "0";
  const sign = a.neg ? "-" : "",
    places = a.double ? 20 : 10;
  let digits = significant(a);
  const { e } = a;
  if (most === undefined) {
    if (e >= 0 && e < places) {
      const fraction = digits.slice(e + 1);
      return sign + digits.slice(0, e + 1).padEnd(e + 1, "0") + (fraction && "." + fraction);
    }
    if (e < 0 && digits.length - e - 1 <= places - 1) return `${sign}0.${"0".repeat(-e - 1)}${digits}`;
  } else digits = digits.slice(0, most).padEnd(most, "0");
  const fraction = digits.slice(1),
    power = String(Math.abs(e)).padStart(2, "0");
  return `${sign}${digits[0]}${fraction && "." + fraction}${a.double ? "D" : "E"}${e < 0 ? "-" : "+"}${power}`;
}

const Digit = /[0-9]/;
/**
 * 文字の並びの始めから、符号のない数を読む。数の途中の空白は、先が数の続きなら飛ばす。
 * @param {string} s
 * @param {number} [at=0]
 * @returns {{num: Num, end: number} | null} 数でなければ null。end は数の次の位置。
 */
export function parse(s, at = 0) {
  const skip = i => {
    while (s[i] === " ") i++;
    return i;
  };
  if (!s[at] || !(Digit.test(s[at]) || s[at] === ".")) return null;
  let whole = "",
    fraction = "",
    dot = false,
    end = at;
  for (let i = at; ; i = skip(i)) {
    const c = s[i] ?? "";
    if (Digit.test(c)) {
      if (dot) fraction += c;
      else whole += c;
    } else if (c === ".") dot = true;
    else break;
    end = ++i;
  }
  // 指数：E か D の後ろに、符号と数字。数字がなければ数の続きではない。
  let exponent = 0,
    letter = "";
  const mark = skip(end),
    c = (s[mark] ?? "").toUpperCase();
  if (c === "E" || c === "D") {
    let i = skip(mark + 1);
    const sign = s[i];
    if (sign === "+" || sign === "-") i = skip(i + 1);
    if (Digit.test(s[i] ?? "")) {
      let digits = "";
      for (; Digit.test(s[i] ?? ""); i = skip(i)) {
        digits += s[i];
        end = ++i;
      }
      exponent = Number(digits.slice(-2)) * (sign === "-" ? -1 : 1);
      letter = c;
    }
  }
  if (s[skip(end)] === "!") end = skip(end);
  const type = s[end] === "#" || s[end] === "!" ? s[end++] : "",
    lead = whole.replace(/^0+/, ""),
    count = (lead || "0").length + fraction.length,
    double = type === "#" || (!type && (letter === "D" || (count >= 11 && letter !== "E")));
  const m = BigInt(lead + fraction || "0"),
    value = normal(false, m, exponent - fraction.length, double || count > SingleDigits);
  return { num: double ? round(toDouble(value)) : toSingle(value), end };
}

/**
 * 数を 40 ビットの整数（負は 2 の補数）にする。
 * @param {Num} a 整数。
 * @returns {bigint}
 */
export function to40(a) {
  const v = toBig(a);
  if (a.e > 9 || v > 9999999999n || v < -9999999999n) throw new BasicError(Fault.Overflow);
  return BigInt.asUintN(40, v);
}
/** 40 ビットの整数を 16 進の文字にする。 */
export const hexText = a => to40(a).toString(16).toUpperCase();
