// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体のどの部分からも使う、CPU のレジスタと内部 RAM の番号、時間、働きが待つときの印。
import { CpuHz } from "../core.js";

/** ミリ秒 → サイクル数。 @param {number} value */
export const ms = value => Math.round((value * CpuHz) / 1000);

/** CPU のレジスタの番号（コアの REGNAME）。 */
export const R = { A: 0, IL: 1, BA: 2, I: 3, X: 4, Y: 5, U: 7, S: 8, P: 9, F: 10 };
/** F のビット。 */
export const Carry = 1,
  Zero = 2;

/** CPU の内部 RAM の番地。 */
export const Im = {
  Text: 0xcb,
  Data: 0xce,
  BasicWork: 0xd1,
  BL: 0xd4,
  BH: 0xd5,
  CL: 0xd6,
  CH: 0xd7,
  DL: 0xd8,
  DH: 0xd9,
  SI: 0xda,
  DI: 0xdd,
  IocsWork: 0xe6,
  IISR: 0xeb,
  BP: 0xec,
  PX: 0xed,
  PY: 0xee,
  EOL: 0xf3,
  IMR: 0xfb,
  ISR: 0xfc,
  SCR: 0xfd,
  SSR: 0xff,
};

/** BASIC のモード。 */
export const Mode = { Run: 1, Pro: 2 };

/** 次の速いタイマーまで待つ印（yield する）。 */
export const Tick = Symbol("tick");
/** 電源を切り、入るまで待つ印（yield する）。 */
export const PowerOff = Symbol("power off");
