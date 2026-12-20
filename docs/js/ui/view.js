// SPDX-License-Identifier: GPL-2.0-or-later
// 表示の切り替え（ケース全体・2 段・画面だけ・ゲーム）と、画面の絵の大きさ。
import { ScreenOnlyRatio } from "../screen.js";
import * as store from "../store.js";
import { $ } from "./dom.js";
import { screen } from "./machine.js";
import { releaseTouchPad } from "./touchpad.js";
import { params } from "./urlprogram.js";

/** 「ゲーム」の表示で、下のボタンに残す高さ：表示の場所の高さに対する割合と、その上限（css 単位）。 */
const PadShare = 0.46,
  PadHeight = 190;
/** 十字キーと 4 つのボタンの大きさの上限（css 単位）。 */
const PadSize = 220;

/** 「画面だけ」から戻るときの表示。 */
let lastNormalView = "auto";

/** 画面の絵を作ったときの devicePixelRatio。 */
export let drawnRatio = 0;

/** 画面の絵を、表示の場所（#stage）の大きさ（少なくとも 200×150）と、選んだ表示に合わせる。 */
export function layout() {
  const rect = $("stage").getBoundingClientRect();
  const mode = $("viewMode")?.value ?? "auto";
  drawnRatio = devicePixelRatio;
  if (mode === "game") layoutGame(rect.width, rect.height);
  else screen.resize(Math.max(200, rect.width), Math.max(150, rect.height), mode);
}

/**
 * 「ゲーム」の表示：上に液晶をできるだけ大きく、その下に十字キーと 4 つのボタンを置く。
 * @param {number} width 表示の場所の幅（css 単位）。
 * @param {number} height 高さ。
 */
function layoutGame(width, height) {
  const lcd = Math.min(width * ScreenOnlyRatio, height - Math.min(height * PadShare, PadHeight)),
    pad = height - lcd;
  screen.resize(Math.max(200, width), Math.max(50, lcd), "screen");
  $("touchPad").style.height = `${pad}px`;
  $("touchPad").style.setProperty("--size", `${Math.min(pad - 10, width * 0.44, PadSize)}px`);
}

/**
 * 表示を切り替える。keep なら次に開いたときも同じ表示にする。
 * @param {string} mode "auto"・"whole"・"split"・"screen"（Screen.resize の mode）か "game"。
 * @param {boolean} [keep=true] この端末に保存するか。
 */
function setView(mode, keep = true) {
  if (mode !== "screen") lastNormalView = mode;
  $("viewMode").value = mode;
  $("touchPad").hidden = mode !== "game";
  document.body.classList.toggle("game", mode === "game");
  releaseTouchPad();
  layout();
  if (keep) store.set("viewMode", mode);
}

/** 「画面だけ」なら、その前の表示に戻す（「ゲーム」では、遊んでいる間に触れて変わらないように、何もしない）。 */
export function leaveScreenOnly() {
  if ($("viewMode").value === "screen") setView(lastNormalView);
}

/**
 * 前に選んだ表示にする（起動のとき）。URL に view= があれば、このときだけその表示にする（覚えない）。
 * @returns {Promise<void>}
 */
export async function openView() {
  const view = await store.get("viewMode");
  if (view) setView(view, false);
  const asked = params.get("view");
  if (["auto", "whole", "split", "screen", "game"].includes(asked)) setView(asked, false);
}

window.addEventListener("resize", () => layout());
new ResizeObserver(() => layout()).observe($("stage"));

// 選んだら選択欄から離れる（そのまま PC のキーボードで打てるように）。
$("viewMode").addEventListener("change", () => {
  setView($("viewMode").value);
  $("viewMode").blur();
});
