// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体で使う、文字とバイトの変え方。文字列の 1 文字が、本体の 1 バイト。

/** 文字列 → 文字コードの並び。 @param {string} text @returns {number[]} */
export const codesOf = text => Array.from(text, c => c.charCodeAt(0));

/** 1 度に文字にするバイト数（大きい並びを一度に渡すと、関数に渡せる数を超える）。 */
const Piece = 8192;

/** 文字コードの並び → 文字列。 @param {ArrayLike<number>} bytes @returns {string} */
export function textOf(bytes) {
  let out = "";
  for (let at = 0; at < bytes.length; at += Piece)
    out += String.fromCharCode.apply(null, Array.prototype.slice.call(bytes, at, at + Piece));
  return out;
}

/** 英字の小文字だけを大文字にする（toUpperCase() は、カナのコード B5h と DFh も別の文字に変える）。 @param {string} text */
export const upper = text => text.replace(/[a-z]/g, c => c.toUpperCase());

/** 数 → 3 バイト（下の桁が先）。 @param {number} v @returns {number[]} */
export const le3 = v => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff];
/** 並びの at から 3 バイトの数（下の桁が先）。 @param {ArrayLike<number>} b @param {number} at @returns {number} */
export const read3 = (b, at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
