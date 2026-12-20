// SPDX-License-Identifier: GPL-2.0-or-later
// 入力欄の値を読む・欄に出す文を作る。
import { hex5 } from "../core.js";
import { tr } from "../lang.js";

/**
 * 読めなかった文字列を、知らせる文に入れる長さにする（リンクに書いた長い文を、このサイトの知らせのように出させない）。
 * @param {string} text 元の文字列。
 * @returns {string} 20 文字まで。それより長ければ、続きを「…」にする。
 */
export function brief(text) {
  const characters = [...text];
  return characters.length > 20 ? characters.slice(0, 20).join("") + "…" : text;
}

/**
 * 16 進の数（&H や h は付いていてもよい）。空なら null、読めなければ例外。
 * @param {string | null} text 読む文字列（前後の空白は無視。null は空と同じ）。
 * @param {number} max 許す最大の値。
 * @param {string} what 例外の文に入れる、何の値か（"call=" など）。
 * @returns {number | null} 読んだ数（0〜max）。空なら null。
 * @throws {Error} 16 進の 1〜6 桁でない、または max を超えるとき。
 */
export function parseHex(text, max, what) {
  const digits = (text ?? "").trim().replace(/^&H/i, "").replace(/h$/i, "");
  if (!digits) return null;
  const value = /^[0-9a-f]{1,6}$/i.test(digits) ? parseInt(digits, 16) : NaN;
  if (!(value >= 0 && value <= max)) {
    const most = max.toString(16).toUpperCase();
    throw new Error(
      tr(
        `${what}「${brief(text)}」は 16 進の数（${most} まで）として読めません。`,
        `${what} "${brief(text)}" is not a hexadecimal number (up to ${most}).`,
      ),
    );
  }
  return value;
}

/**
 * 名前として使える形にする（英数字と . - _ だけ、拡張子を除いて 32 文字まで）。
 * @param {string | null} name 元の名前。
 * @param {string} fallback 名前がないときに使う名前。拡張子だけ残るときは、その拡張子を除いたところを使う。
 * @returns {string}
 */
export function fileName(name, fallback) {
  const cleaned = (name ?? "").replace(/[^\w.\-]/g, ""),
    [extension] = cleaned.match(/\.\w{1,8}$/) ?? [""],
    stem = cleaned.slice(0, cleaned.length - extension.length).slice(0, 32);
  if (/\w/.test(stem)) return stem + extension;
  return extension ? fallback.replace(/\.\w*$/, "") + extension : fallback;
}

/**
 * いまの機械語エリアの説明。
 * @param {{start: number, size: number} | null} area basicram.js の machineCodeArea() の戻り値。
 * @returns {string} 説明。area が null なら ""。
 */
export function areaNowText(area) {
  if (!area) return "";
  if (!area.size) return tr("いまは機械語エリアがありません。", "There is no machine-code area now.");
  return tr(
    `いまの機械語エリア：${hex5(area.start)}〜BFBFF（${area.size.toString(16).toUpperCase()}h バイト）`,
    `Machine-code area now: ${hex5(area.start)}-BFBFF (${area.size.toString(16).toUpperCase()}h bytes)`,
  );
}
