// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の表示の形：PRINT の数と、USING の書式。
import { BasicError, Fault } from "./errors.js";
import { Num, hexText, normal, round, ten, text as numberText, zero } from "./num.js";

/** 数の欄の、整数部の桁の上限。 */
const MostWhole = 27;
/** 整数部を出せる桁の上限。 */
const MostDigits = 20;
/** 13 桁の欄に入る文字数。 */
export const FieldText = 12;

/**
 * PRINT で出す数の文字（符号なし）。
 * @param {Num} v
 * @returns {string}
 */
export function plainText(v) {
  if (v.hex) return hexText(v);
  return numberText(round(v)).replace("-", m => (v.neg ? "" : m));
}
/** 負の符号を出すか（16 進の数は出さない）。 @param {Num} v */
export const showsMinus = v => v.neg && !v.hex;

/**
 * 13 桁の欄に入れる数の文字：符号を入れて 13 文字以上の指数表示は、仮数を 6 桁に切る。
 * @param {Num} v 単精度の数。
 * @returns {string}
 */
export function shortText(v) {
  const out = plainText(v),
    mark = out.indexOf("E");
  return out.length >= FieldText && mark >= 8 && !v.hex ? out.slice(0, 7) + out.slice(mark) : out;
}

/** 欄になる所：& の並びか、数の形。数の形は [+]、** と # と ,、小数部、^、後ろの符号。 */
const FieldPattern = /&+|(?:\+(?=#)(?:#[#,]*)(?:\.#*)?\^*|(?:\*\*[#,]*(?:\.#*)?|#[#,]*(?:\.#*)?|\.#+)\^*[-+]?)/g;

/**
 * USING の書式を欄に分ける。
 * @param {string} format
 * @returns {object[]} 数の欄は {whole, fraction, dot, comma, power, plus, stars, after}、文字の欄は {width}。
 *   どちらも lead（欄の前に出す文字。最初の欄だけ）と tail（欄の後ろに出す文字）を持つ。
 * @throws {BasicError} 欄がないとき。
 */
export function parseFormat(format) {
  const found = [...format.matchAll(FieldPattern)];
  if (!found.length) throw new BasicError(Fault.Using);
  return found.map(({ 0: part, index }, i) => {
    const lead = i ? "" : format.slice(0, index),
      tail = format.slice(index + part.length, found[i + 1]?.index);
    if (part[0] === "&") return { width: part.length, lead, tail };
    const plus = part[0] === "+",
      after = plus ? "" : (/[-+]$/.exec(part)?.[0] ?? ""),
      body = part.slice(0, part.length - after.length),
      power = body.endsWith("^"),
      [whole, fraction = ""] = body.replace(/\^+$/, "").split(".");
    return {
      whole: Math.min(whole.length, MostWhole),
      fraction: Math.min(fraction.length, power ? 19 : 20),
      dot: body.includes("."),
      comma: whole.includes(","),
      power,
      plus,
      stars: whole.startsWith("**"),
      after,
      lead,
      tail,
    };
  });
}

/**
 * 数を、数の欄の形の文字にする。
 * @param {Num} v
 * @param {object} field parseFormat() の数の欄。
 * @returns {string}
 * @throws {BasicError} 入らないとき。
 */
export function formatNumber(v, { whole, fraction, dot, comma, power, plus, stars, after }) {
  const r = round(v),
    digits = r.m.toString().slice(0, r.double ? 20 : 10),
    digit = i => digits[i] ?? "0",
    fill = stars ? "*" : " ",
    sign = after ? "" : v.neg ? "-" : plus ? "+" : "",
    end = after && (v.neg ? "-" : after === "+" ? "+" : " ");
  const take = (from, count) =>
    Array.from({ length: count }, (_, i) => (from + i < 0 ? "0" : digit(from + i))).join("");
  if (power) {
    const e = r.zero ? 0 : r.e;
    return (
      (sign || fill) +
      digit(0) +
      (dot ? "." + take(1, fraction) : "") +
      (r.double ? "D" : "E") +
      (e < 0 ? "-" : "+") +
      String(Math.abs(e)).padStart(2, "0") +
      end
    );
  }
  let out = r.e < 0 ? "0" : take(0, r.e + 1);
  if (out.length > MostDigits) throw new BasicError(Fault.CantPrint);
  if (comma) out = out.replace(/\B(?=(\d{3})+$)/g, ",");
  out = sign + out;
  if (out.length > whole) throw new BasicError(Fault.CantPrint);
  return out.padStart(whole, fill) + (dot ? "." + take(r.e + 1, fraction) : "") + end;
}

/**
 * MDF：数の欄の桁で丸める。
 * @param {Num} v
 * @param {object | null} field 数の欄（null ならそのまま返す）。
 * @param {number} threshold 切り捨てる部分の先頭の桁が、これより大きければ切り上げる。
 * @returns {Num}
 */
export function roundToFormat(v, field, threshold) {
  if (!field || v.zero) return v;
  if (!field.power && Math.max(v.e, 0) + 1 > field.whole - 1) throw new BasicError(Fault.IllegalCall);
  if (!field.dot) return v;
  const keep = (field.power ? 1 : v.e + 1) + field.fraction,
    cut = v.digits - keep;
  if (cut <= 0) return v;
  if (keep < 0) return zero(v.double);
  const unit = ten(cut),
    up = (v.m / ten(cut - 1)) % 10n > BigInt(threshold) ? 1n : 0n;
  return normal(v.neg, (v.m / unit + up) * unit, v.e - v.digits + 1, v.double);
}
