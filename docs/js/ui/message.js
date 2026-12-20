// SPDX-License-Identifier: GPL-2.0-or-later
// 画面の下に重ねて出す、知らせる文。
import { $ } from "./dom.js";

/** 文を消すタイマー。 */
let messageTimer = 0;

/**
 * 画面の下（#status）に知らせる文を重ねて出す。6 秒（error なら 12 秒）たつと消える。
 * @param {string} text 出す文。
 * @param {boolean} [error=false] エラーとして出すか（#status に error のクラスを付ける）。
 * @param {boolean} [quiet=false] true ならコンソールに出さない（途中経過など）。
 */
export function notify(text, error = false, quiet = false) {
  const el = $("status");
  el.textContent = text;
  el.classList.toggle("error", error);
  el.hidden = false;
  if (!quiet) console.log(text);
  clearTimeout(messageTimer);
  messageTimer = setTimeout(hideMessage, error ? 12000 : 6000);
}

/** 知らせる文を消す。 */
export function hideMessage() {
  clearTimeout(messageTimer);
  $("status").hidden = true;
}

/** いま出している文を、次の文か hideMessage() まで消さない（長く待つとき）。 */
export const keepMessage = () => clearTimeout(messageTimer);
