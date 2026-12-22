// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の数学の関数。
//
// 答えの桁（14 桁、倍精度は 24 桁）よりずっと多い桁で計算してから切り捨てる。計算には、10^S 倍した整数
// （固定小数点の BigInt。S = scale）を使う。
import { BasicError, Fault } from "./errors.js";
import {
  Num,
  absolute,
  add,
  compare,
  divide,
  floor,
  fromInt,
  multiply,
  negate,
  normal,
  subtract,
  ten,
  toDouble,
  toBig,
  trim,
  truncate,
  zero,
} from "./num.js";

const illegal = () => new BasicError(Fault.IllegalCall);
/** ふだんの計算の桁数（小数点の後ろ）。 */
const Scale = 60;

const big = v => (v < 0n ? -v : v);
/** 固定小数点の掛け算。 */
const mul = (a, b, one) => (a * b) / one;

/** 整数の平方根（切り捨て）。 @param {bigint} v @returns {bigint} */
function squareRoot(v) {
  if (v < 2n) return v;
  let x = ten(Math.ceil(v.toString().length / 2));
  for (;;) {
    const next = (x + v / x) >> 1n;
    if (next >= x) return x;
    x = next;
  }
}

// ---- 固定小数点の関数 --------------------------------------------------------------------------
/** 2 atanh(t) = ln((1+t)/(1−t))。 */
function twiceAtanh(t, one) {
  const square = mul(t, t, one);
  let term = t,
    sum = 0n;
  for (let n = 1n; term !== 0n; n += 2n, term = mul(term, square, one)) sum += term / n;
  return 2n * sum;
}
/** atan(t)（|t| は小さいこと）。 */
function atanSeries(t, one) {
  const square = mul(t, t, one);
  let term = t,
    sum = 0n;
  for (let n = 1n; term !== 0n; n += 2n, term = -mul(term, square, one)) sum += term / n;
  return sum;
}
const constants = new Map();
/** その桁数の定数。 @param {number} scale @returns {{one: bigint, pi: bigint, ln2: bigint, ln10: bigint}} */
function constantsOf(scale) {
  let c = constants.get(scale);
  if (!c) {
    const one = ten(scale + 10),
      cut = v => v / ten(10),
      ln2 = twiceAtanh(one / 3n, one);
    c = {
      one: ten(scale),
      pi: cut(16n * atanSeries(one / 5n, one) - 4n * atanSeries(one / 239n, one)),
      ln2: cut(ln2),
      ln10: cut(3n * ln2 + twiceAtanh(one / 9n, one)),
    };
    constants.set(scale, c);
  }
  return c;
}
/** 自然対数（v > 0）。 */
function ln(v, scale) {
  const { one, ln2, ln10 } = constantsOf(scale);
  const e = v.toString().length - 1 - scale;
  v = e >= 0 ? v / ten(e) : v * ten(-e);
  let halves = 0n;
  for (; v * 2n > one * 3n; halves++) v /= 2n;
  return twiceAtanh(((v - one) * one) / (v + one), one) + halves * ln2 + BigInt(e) * ln10;
}
/** 数の自然対数（桁の端まで正しく）。 @param {Num} a 正の数。 @returns {bigint} */
function lnOf(a, scale = Scale) {
  const { ln10 } = constantsOf(scale);
  return ln(a.m * ten(scale - a.digits + 1), scale) + BigInt(a.e) * ln10;
}
/** e^v を、値と 10 の指数に分けて返す。 @returns {{value: bigint, e: number}} value × 10^e。 */
function exp(v, scale = Scale) {
  const { one, ln10 } = constantsOf(scale);
  let e = v / ln10;
  let rest = v - e * ln10;
  if (rest < 0n) {
    rest += ln10;
    e -= 1n;
  }
  // 1/16 にして級数で求め、4 回 2 乗する
  rest /= 16n;
  let term = one,
    sum = 0n;
  for (let n = 1n; term !== 0n; n++) {
    sum += term;
    term = mul(term, rest, one) / n;
  }
  for (let i = 0; i < 4; i++) sum = mul(sum, sum, one);
  return { value: sum, e: Number(e) };
}
/** sin と cos（0 ≤ v ≤ π/4 くらい）。 */
function sinCos(v, one) {
  const square = mul(v, v, one);
  const series = (term, n) => {
    let sum = 0n;
    for (; term !== 0n; n += 2n) {
      sum += term;
      term = -mul(term, square, one) / (n * (n + 1n));
    }
    return sum;
  };
  return { sin: series(v, 2n), cos: series(one, 1n) };
}
/** atan(v)（v ≥ 0）。 */
function atan(v, scale) {
  const { one, pi } = constantsOf(scale);
  if (v > one) return pi / 2n - atan((one * one) / v, scale);
  let times = 1n;
  for (; v * 5n > one; times *= 2n) v = (v * one) / (one + squareRoot(one * one + v * v));
  return times * atanSeries(v, one);
}

// ---- 数との変換 --------------------------------------------------------------------------------
/** 数 → 固定小数点。 @param {Num} a @param {number} scale */
function toFixed(a, scale) {
  const move = scale + a.e - a.digits + 1,
    v = move >= 0 ? a.m * ten(move) : a.m / ten(-move);
  return a.neg ? -v : v;
}
/**
 * 関数の答えにする：切り捨てて、端を整える（終わりの 2 桁が 05 以下なら 0、95 以上なら繰り上げ）。
 * @param {bigint} v 値 × 10^scale。
 * @param {number} scale
 * @param {boolean} double
 * @returns {Num}
 */
function result(v, scale, double) {
  let a = normal(v < 0n, big(v), -scale, double);
  const last = a.m % 100n;
  if (last !== 0n && last <= 5n) a = new Num(a.neg, a.e, a.m - last, double);
  else if (last >= 95n) a = normal(a.neg, a.m + 100n - last, a.e - a.digits + 1, double);
  return trim(a);
}
/** 小さい数でも桁が足りる、固定小数点の桁数。 @param {Num} a */
const scaleFor = a => Scale + (a.e < 0 ? -a.e : 0);

// ---- 角度 --------------------------------------------------------------------------------------
/** 角度の単位（BFC5Ch の値）の、半回転の大きさ（ラジアンは 0）。 */
const halfTurn = unit => (unit & 1 ? 180n : unit & 2 ? 200n : 0n);
/** PI から計算した直角（PI/2）。 @param {boolean} double */
const rightAngle = double => divide(pi(double), fromInt(2));
const Half = normal(false, 5n, -1, false);
/** 角度 → ラジアンの固定小数点（1 回転の中に入れる）。符号は別に返す。 */
function radians(a, unit) {
  const scale = scaleFor(a),
    { one, pi } = constantsOf(scale),
    half = halfTurn(unit),
    turn = half ? 2n * half * one : 2n * pi;
  const limit = half === 200n ? 1.111111111e10 : half ? 1e10 : 174532925;
  if (a.e >= 8 && Number(a.m) * 10 ** (a.e - a.digits + 1) >= limit) throw illegal();
  // 一番近い直角の倍数を引くと、引き算の端の桁の決まりで 0 になるなら、ちょうど直角にする（純正と同じく
  // COS(PI/2) や SIN PI は 0、TAN(PI/2) は Overflow）
  if (!half) {
    const right = rightAngle(a.double),
      quarters = floor(add(divide(absolute(a), right), Half));
    if (subtract(absolute(a), multiply(quarters, right)).zero)
      return { v: ((toBig(quarters) % 4n) * pi) / 2n, scale, one, pi };
  }
  const v = big(toFixed(a, scale)) % turn;
  return { v: half ? (v * pi) / (half * one) : v, scale, one, pi };
}
/** sin、cos、tan。 */
function circular(a, unit) {
  let { v, scale, one, pi } = radians(a, unit);
  let sinNeg = a.neg,
    cosNeg = false;
  if (v >= pi) {
    v -= pi;
    sinNeg = !sinNeg;
    cosNeg = true;
  }
  if (v * 2n > pi) {
    v = pi - v;
    cosNeg = !cosNeg;
  }
  const swap = v * 4n > pi,
    { sin, cos } = sinCos(swap ? pi / 2n - v : v, one);
  const [s, c] = swap ? [cos, sin] : [sin, cos];
  return { sin: sinNeg ? -s : s, cos: cosNeg ? -c : c, scale, one };
}
export const sin = (a, unit) => {
  const r = circular(a, unit);
  return result(r.sin, r.scale, a.double);
};
export const cos = (a, unit) => {
  const r = circular(a, unit);
  // 直角の cos は、π の端数の分だけ 0 からずれる
  return big(r.cos) < ten(r.scale - 45) ? zero(a.double) : result(r.cos, r.scale, a.double);
};
export const tan = (a, unit) => {
  const r = circular(a, unit);
  if (big(r.cos) < ten(r.scale - 45)) throw new BasicError(Fault.Overflow);
  return result((r.sin * r.one) / r.cos, r.scale, a.double);
};
/** ラジアンの固定小数点 → 今の単位の数。 */
function toUnit(v, scale, unit, double) {
  const half = halfTurn(unit);
  return result(half ? (v * half * ten(scale)) / constantsOf(scale).pi : v, scale, double);
}
export function atn(a, unit) {
  const scale = scaleFor(a) + 10,
    v = atan(big(toFixed(a, scale)), scale);
  return toUnit(a.neg ? -v : v, scale, unit, a.double);
}
/** asin のラジアン（|a| ≤ 1）。 */
function asin(a, scale) {
  const { one, pi } = constantsOf(scale),
    v = big(toFixed(a, scale));
  if (v > one) throw illegal();
  const angle = v === one ? pi / 2n : atan((v * one) / squareRoot(one * one - v * v), scale);
  return a.neg ? -angle : angle;
}
export const asn = (a, unit) => {
  const scale = scaleFor(a) + 10;
  return toUnit(asin(a, scale), scale, unit, a.double);
};
export const acs = (a, unit) => {
  const scale = scaleFor(a) + 10;
  return toUnit(constantsOf(scale).pi / 2n - asin(a, scale), scale, unit, a.double);
};
/** π。 @param {boolean} double */
export const pi = double => (double ? normal(false, constantsOf(Scale).pi, -Scale, true) : SinglePi);
/** 単精度の π は、14 桁に四捨五入してある。 */
const SinglePi = normal(false, 31415926535898n, -13, false);

// ---- 指数と対数 --------------------------------------------------------------------------------
/** 0 より大きくなければエラー。 */
function positive(a) {
  if (a.zero || a.neg) throw illegal();
}
export function ln_(a) {
  positive(a);
  return result(lnOf(a, Scale + 10), Scale + 10, a.double);
}
export function log(a) {
  positive(a);
  const scale = Scale + 10,
    { one, ln10 } = constantsOf(scale);
  return result((lnOf(a, scale) * one) / ln10, scale, a.double);
}
/** 指数にしたとき大きすぎ、小さすぎる値を先に除く。 @returns {Num | null} */
function tooLarge(a) {
  if (a.e < 4) return null;
  if (!a.neg) throw new BasicError(Fault.Overflow);
  return zero(a.double);
}
/** 固定小数点の指数 → 数。 */
function expResult(v, scale, double) {
  const { value, e } = exp(v, scale);
  if (e > 100) throw new BasicError(Fault.Overflow);
  return e < -101 ? zero(double) : result(value, scale - e, double);
}
export function exp_(a) {
  return tooLarge(a) ?? expResult(toFixed(a, Scale + 10), Scale + 10, a.double);
}
export function tenTo(a) {
  const scale = Scale + 10,
    { one, ln10 } = constantsOf(scale);
  return tooLarge(a) ?? expResult(mul(toFixed(a, scale), ln10, one), scale, a.double);
}
/** 整数か。 @param {Num} a */
export function isInteger(a) {
  const whole = truncate(a);
  return whole.m === a.m && whole.e === a.e;
}
/** 整数が奇数か。 */
const isOdd = a => a.e < a.digits && (a.m / ten(a.digits - 1 - a.e)) % 2n === 1n;
/** 1/a が整数なら、その整数（端を整えた値で見る）。 */
function inverseInteger(a) {
  const inverse = divide(fromInt(1), a);
  return isInteger(inverse) ? inverse : null;
}

/** x の y 乗。 @param {Num} x @param {Num} y @returns {Num} */
export function power(x, y) {
  const double = x.double || y.double;
  if (double) [x, y] = [toDouble(x), toDouble(y)];
  if (x.zero) {
    if (y.zero || y.neg) throw illegal();
    return zero(double);
  }
  if (y.zero) return normal(false, 1n, 0, double);
  let neg = false;
  if (x.neg) {
    if (isInteger(y)) neg = isOdd(y);
    else {
      const root = inverseInteger(y);
      if (!root || !isOdd(root)) throw illegal();
      neg = true;
    }
  }
  const scale = Scale + 20,
    { one } = constantsOf(scale),
    logarithm = mul(lnOf(x, scale), toFixed(y, scale), one),
    r = expResult(logarithm, scale, double);
  return neg ? negate(r) : r;
}
/** y ROT x：y の x 乗根。 */
export function root(y, x) {
  if (x.zero) throw new BasicError(Fault.DivisionByZero);
  if (y.zero) {
    if (x.neg) throw illegal();
    return y;
  }
  if (y.neg) {
    const inverse = inverseInteger(x),
      odd = isInteger(x) && isOdd(x);
    if (!odd && !inverse) throw illegal();
    const r = root(negate(y), x);
    return odd || isOdd(inverse) ? negate(r) : r;
  }
  // とても小さい x でも 0 にならない桁で割る（ふつうの x は、いつもの桁のまま）
  const scale = Scale + 10 + Math.max(0, -x.e - Scale),
    double = x.double || y.double,
    { one } = constantsOf(scale);
  return expResult((lnOf(y, scale) * one) / toFixed(x, scale), scale, double);
}
/** 平方根（正しい値を切り捨て）。 */
export function sqr(a) {
  if (a.neg) throw illegal();
  if (a.zero) return a;
  const odd = a.e & 1,
    half = (a.e - odd) / 2,
    d = a.digits;
  // a = m × 10^(e − d + 1)。m × 10^(d − 1 + odd) の平方根が、ちょうど d 桁になる
  return trim(normal(false, squareRoot(a.m * ten(d - 1 + odd)), half - d + 1, a.double));
}
/** 立方根。 */
export function cur(a) {
  if (a.zero) return a;
  const scale = Scale + 10,
    r = expResult(lnOf(a, scale) / 3n, scale, a.double);
  return a.neg ? negate(r) : r;
}

// ---- 双曲線関数 --------------------------------------------------------------------------------
/** e^x と e^−x（固定小数点）。 */
function bothExp(a) {
  // e^−x が 0 になるほど小さい x は、0 で割ることになる
  if (a.e >= 3) throw new BasicError(a.neg ? Fault.DivisionByZero : Fault.Overflow);
  const scale = 2 * Scale + 100 + (a.e < 0 ? -a.e : 0),
    { one } = constantsOf(scale),
    { value, e } = exp(toFixed(a, scale), scale);
  if (e < -99) throw new BasicError(Fault.DivisionByZero);
  const up = e >= 0 ? value * ten(e) : value / ten(-e);
  return { up, down: (one * one) / up, scale, one };
}
export const hsn = a => {
  const { up, down, scale } = bothExp(a);
  return result((up - down) / 2n, scale, a.double);
};
export const hcs = a => {
  const { up, down, scale } = bothExp(a);
  return result((up + down) / 2n, scale, a.double);
};
export const htn = a => {
  const { up, down, scale, one } = bothExp(a);
  return result(((up - down) * one) / (up + down), scale, a.double);
};
export function ahs(a) {
  if (a.zero) return a;
  const scale = Scale + 2 * Math.abs(a.e),
    { one } = constantsOf(scale),
    v = big(toFixed(a, scale)),
    r = ln(v + squareRoot(v * v + one * one), scale);
  return result(a.neg ? -r : r, scale, a.double);
}
export function ahc(a) {
  const scale = Scale + 10 + 2 * Math.abs(a.e),
    { one } = constantsOf(scale),
    v = toFixed(a, scale);
  if (v < one) throw illegal();
  return result(ln(v + squareRoot(v * v - one * one), scale), scale, a.double);
}
export function aht(a) {
  const scale = scaleFor(a) + 10,
    { one } = constantsOf(scale),
    v = toFixed(a, scale);
  if (v === one) throw new BasicError(Fault.DivisionByZero);
  if (big(v) >= one) throw illegal();
  return result(twiceAtanhWide(v, one, scale) / 2n, scale, a.double);
}
/** 1 に近い t でも速い、2 atanh(t)。 */
const twiceAtanhWide = (t, one, scale) =>
  big(t) * 2n < one ? twiceAtanh(t, one) : ln(((one + t) * one) / (one - t), scale);

// ---- 場合の数 ----------------------------------------------------------------------------------
/** 0 以上の整数でなければエラー。 */
function whole(a) {
  if (a.neg || !isInteger(a)) throw illegal();
}
export function fact(a) {
  whole(a);
  if (a.e > 2) throw new BasicError(Fault.Overflow);
  let m = 1n;
  const n = Number(a.zero ? 0n : a.m / ten(a.digits - 1 - a.e));
  if (n > 69) throw new BasicError(Fault.Overflow);
  for (let i = 2n; i <= n; i++) m *= i;
  return trim(normal(false, m, 0, a.double));
}
/** n、r が整数で、0 ≤ r ≤ n のこと。 */
function choice(n, r) {
  whole(n);
  whole(r);
  if (compare(r, n) > 0) throw illegal();
}
export function npr(n, r) {
  choice(n, r);
  const double = n.double || r.double,
    one = fromInt(1);
  let product = double ? toDouble(one) : one;
  for (let left = r, v = n; !left.zero; left = subtract(left, one), v = subtract(v, one))
    product = multiply(product, v);
  return product;
}
export function ncr(n, r) {
  choice(n, r);
  const other = subtract(n, r),
    k = compare(r, other) > 0 ? other : r,
    one = fromInt(1);
  if (k.e > 3) throw new BasicError(Fault.Overflow);
  const count = k.zero ? 0 : Number(k.m / ten(k.digits - 1 - k.e)),
    base = subtract(n, k);
  let product = n.double || r.double ? toDouble(one) : one;
  for (let i = 1; i <= count; i++) product = divide(multiply(product, add(base, fromInt(i))), fromInt(i));
  return product;
}

// ---- 度分秒と座標 ------------------------------------------------------------------------------
/** 度、分、秒に分けて、k 倍の位取りから別の位取りへ直す。 */
function sexagesimal(a, from, to) {
  const v = absolute(a),
    d = truncate(v),
    f = multiply(subtract(v, d), from),
    m = truncate(f),
    s = multiply(subtract(f, m), from),
    r = add(add(d, divide(m, to)), divide(s, multiply(to, to)));
  return a.neg ? negate(r) : r;
}
/** DEG：d.mmss → 度。 */
export const deg = a => sexagesimal(a, fromInt(100), fromInt(60));
/** DMS：度 → d.mmss。 */
export const dms = a => sexagesimal(a, fromInt(60), fromInt(100));

/** POL：直交座標 → 距離と角度。 @returns {{r: Num, angle: Num}} */
export function pol(x, y, unit) {
  const r = sqr(add(multiply(x, x), multiply(y, y)));
  if (r.zero) throw new BasicError(Fault.IllegalCall); // 原点（2 乗が 0 になるほど近い所も）には角度がない
  const half = halfTurn(unit),
    turn = half ? fromInt(Number(half)) : pi(x.double || y.double);
  if (x.zero) {
    const quarter = divide(turn, fromInt(2));
    return { r, angle: y.neg ? negate(quarter) : quarter };
  }
  const base = atn(divide(y, x), unit);
  return { r, angle: !x.neg ? base : y.neg ? subtract(base, turn) : add(base, turn) };
}
/** REC：距離と角度 → 直交座標。 @returns {{x: Num, y: Num}} */
export const rec = (r, angle, unit) => ({ x: multiply(r, cos(angle, unit)), y: multiply(r, sin(angle, unit)) });
