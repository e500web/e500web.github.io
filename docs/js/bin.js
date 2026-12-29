// SPDX-License-Identifier: GPL-2.0-or-later
// SAVE M の BIN（16 バイトのヘッダーと中身）を読む・作る。3 バイトの数の読み書きも、ここにある。

/**
 * 3 バイトの数を読む（下の桁から）。
 * @param {ArrayLike<number>} b バイト列。
 * @param {number} at 読む位置。
 * @returns {number} 0〜FFFFFFh。
 */
export const le3 = (b, at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);

/**
 * 3 バイトの数を書く（下の桁から）。
 * @param {Uint8Array} b バイト列。
 * @param {number} at 書く位置。
 * @param {number} v 書く数（下の 24 ビットを書く）。
 */
export const put3 = (b, at, v) => {
  b[at] = v & 255;
  b[at + 1] = (v >> 8) & 255;
  b[at + 2] = (v >> 16) & 255;
};

/** SAVE M の BIN のヘッダーの長さ（バイト）。中身はこのあとから。 */
export const HeaderLength = 16;

/**
 * SAVE M のヘッダー（FF 00 06 01 10 長さ:3 開始:3 実行:3 00 0F）を読む。なければ null。
 * 最後の 2 バイト（00 0F）は確かめない。
 * @param {Uint8Array} file ファイルの中身。
 * @returns {{start: number, length: number, exec: number | null} | null} start：書き込む番地、
 *   length：中身のバイト数、exec：実行アドレス（FFFFFFh か FFFFFh を超えるなら null）。
 *   ヘッダーの形でない、長さがファイルと合わない、start が FFFFFh を超えるときは null。
 */
export function readHeader(file) {
  if (
    file.length < HeaderLength ||
    file[0] !== 0xff ||
    file[1] !== 0 ||
    file[2] !== 6 ||
    file[3] !== 1 ||
    file[4] !== 0x10
  )
    return null;
  const length = le3(file, 5),
    start = le3(file, 8),
    exec = le3(file, 11);
  if (length <= 0 || length !== file.length - HeaderLength || start > 0xfffff) return null;
  return { start, length, exec: exec === 0xffffff || exec > 0xfffff ? null : exec };
}

/**
 * 本体のメモリを、SAVE M と同じ形の BIN にする。
 * @param {import("./core.js").Core} core 本体。
 * @param {number} start 最初の番地。
 * @param {number} end 最後の番地（start 以上、FFFFFh まで）。
 * @param {number | null} exec 実行アドレス（なければ null）。
 * @returns {Uint8Array} 16 バイトのヘッダーと中身。
 */
export const savedMemory = (core, start, end, exec) => withHeader(start, core.dump(start, end - start + 1), exec);

/**
 * バイト列の前に SAVE M のヘッダーを付ける。
 * @param {number} start 書き込む番地。
 * @param {Uint8Array} data 中身（1 バイト以上）。
 * @param {number | null} [exec=null] 実行アドレス（なければ null）。
 * @returns {Uint8Array} 16 バイトのヘッダーと中身。
 */
export function withHeader(start, data, exec = null) {
  const file = new Uint8Array(HeaderLength + data.length);
  file.set([0xff, 0, 6, 1, 0x10]);
  put3(file, 5, data.length);
  put3(file, 8, start);
  put3(file, 11, exec ?? 0xffffff);
  file[15] = 0x0f;
  file.set(data, HeaderLength);
  return file;
}
