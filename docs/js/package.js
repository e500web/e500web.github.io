// SPDX-License-Identifier: GPL-2.0-or-later
// .e500 ファイル（機械語エリアと BASIC のプログラム）を読む。Windows 版の ProgramPackage.cs にあたる。
// Windows 版の「ステータス保存」で .e500 を選ぶと書く。機械語エリアはどの RAM の大きさでも BFBFFh で終わるので、
// 内蔵 RAM の大きさが違う本体からでも、同じ番地へ戻せる。
//
//   0  "E500"                 4 バイト
//   4  形式の版（1）          1 バイト
//   5  0                      1 バイト
//   6  機械語エリアの大きさ   3 バイト（下の桁から。BFC00h - 大きさ 〜 BFBFFh。0 ならなし）
//   9  機械語のバイト数       3 バイト（機械語エリアの先頭から。終わりの 00h は除いてある）
//  12  BASIC のバイト数       3 バイト（SAVE と同じ形のプログラム。0 ならなし）
//  15  機械語、続けて BASIC
import { AreaTop, isSavedBasic } from "./basicram.js";
import { le3 } from "./bin.js";
import { tr } from "./lang.js";

/** ヘッダーの長さ（バイト）。 */
const Header = 15;
/** 機械語エリアのいちばん大きい値（内蔵 RAM 256KB の下端 80000h から）。 */
const MostArea = AreaTop - 0x80000;

/**
 * .e500 のファイルか：名前が .e500 か、先頭に "E500" の印と 6 バイト目の 00h がある（URL の名前に .e500 がないとき）。
 * 1 行目が「E500 …」のテキストの BAS もあるが、テキストに 00h はなく、本体が保存した BAS と BIN は FFh で始まるので、取り違えない。
 * @param {string} name ファイルの名前。
 * @param {Uint8Array} bytes ファイルの中身。
 * @returns {boolean}
 */
export const isPackage = (name, bytes) =>
  /\.e500$/i.test(name) || (String.fromCharCode(...bytes.subarray(0, 4)) === "E500" && bytes[5] === 0);

/**
 * .e500 ファイルを読む。
 * @param {Uint8Array} bytes ファイルの中身。
 * @returns {{areaSize: number, areaStart: number, code: Uint8Array, basic: Uint8Array}} areaSize：機械語エリアの大きさ、
 *   areaStart：その先頭の番地、code：先頭から書く機械語、basic：SAVE と同じ形のプログラム（なければ空）。
 * @throws {Error} .e500 の形でないとき。
 */
export function parsePackage(bytes) {
  const bad = (ja, en) => new Error(tr(`.e500 ファイルとして読めません（${ja}）。`, `Not a .e500 file (${en}).`));
  if (bytes.length < Header || String.fromCharCode(...bytes.subarray(0, 4)) !== "E500")
    throw bad("印がありません", "no mark");
  if (bytes[4] !== 1) throw bad(`形式の版 ${bytes[4]} は読めません`, `format version ${bytes[4]} is not known`);
  const areaSize = le3(bytes, 6),
    code = le3(bytes, 9),
    basic = le3(bytes, 12);
  if (Header + code + basic !== bytes.length) throw bad("長さが合いません", "the lengths do not add up");
  if (code > areaSize || areaSize > MostArea) throw bad("機械語エリアの大きさが不正です", "bad machine-code area size");
  const p = {
    areaSize,
    areaStart: AreaTop - areaSize,
    code: bytes.slice(Header, Header + code),
    basic: bytes.slice(Header + code),
  };
  if (basic > 0 && !isSavedBasic(p.basic)) throw bad("BASIC のプログラムの形が不正です", "bad BASIC program");
  return p;
}
