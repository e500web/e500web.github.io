// SPDX-License-Identifier: GPL-2.0-or-later
// 使い方の画面（dlgHelp）と、その中の言語と画面のテーマ色の切り替え。
import { applyLanguage, language, setLanguage } from "../lang.js";
import { keysE500 } from "../layout.js";
import { $, onClick } from "./dom.js";
import { updateFullButton } from "./homescreen.js";
import { screen } from "./machine.js";
import { updateRecordButton } from "./recordwindow.js";
import { updateAfterimageButton, updatePauseButton } from "./toolbar.js";
import { updateSoundButton } from "./volume.js";
import { params } from "./urlprogram.js";

onClick("btnHelp", () => $("dlgHelp").showModal());

onClick("helpClose", () => $("dlgHelp").close());

// ---- 言語 --------------------------------------------------------------------------------------
$("langSelect").value = language();
applyLanguage();

$("langSelect").addEventListener("change", () => {
  setLanguage($("langSelect").value);
  // URL に lang= が残っていると、次に開いたときに元の言語に戻る
  const url = new URL(location.href);
  url.searchParams.delete("lang");
  if (params.has("lang")) history.replaceState(null, "", url);
  screen.setKeys(keysE500(language() === "en"));
  // いまの状態で説明が変わるボタンは、あらためて合わせる。
  updateSoundButton();
  updatePauseButton();
  updateAfterimageButton();
  updateFullButton();
  updateRecordButton();
});

// ---- 画面のテーマ色 ----------------------------------------------------------------------------
/**
 * 画面のテーマ色を変える（色は css/style.css）。初めの色は index.html の初めのスクリプトが決める。
 * @param {string} theme "dark"（黒）か "light"（白）。
 */
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  // スマホで、ブラウザの帯の色も合わせる
  const bar = getComputedStyle(document.documentElement).getPropertyValue("--bar").trim();
  document.querySelector("meta[name=theme-color]").content = bar;
}

$("themeSelect").value = document.documentElement.dataset.theme || "dark";
setTheme($("themeSelect").value);

$("themeSelect").addEventListener("change", () => {
  const theme = $("themeSelect").value;
  setTheme(theme);
  try {
    localStorage.setItem("theme", theme); // index.html の初めのスクリプトが読む
  } catch {} // 保存できなくても、いまの表示は変わる
});
