// SPDX-License-Identifier: GPL-2.0-or-later
// 音のボタンと、押すと下に出る音量の調整（#volume）。
import { tr } from "../lang.js";
import * as store from "../store.js";
import { $, onClick } from "./dom.js";
import { sound } from "./machine.js";

/** 初めの音量（%）。音量 0 で消した音を、また出すときの音量にも使う。 */
const DefaultVolume = 50;

/**
 * 音を出せるようにする（利用者の操作の中で呼ぶ）。もう出せるとき、出せないと分かっているときは何もしない。
 * @returns {Promise<void>}
 */
export async function unlockSound() {
  if (!sound.running && !sound.failed) await sound.start();
}

/** いまの音量（%）。 */
const percent = () => Math.round(sound.volume * 100);

/** 音のボタンと音量の調整の絵・数・説明を、いまの音量に合わせる。 */
export function updateSoundButton() {
  const silent = sound.muted || !sound.volume;
  $("btnSound").textContent = $("volumeMute").textContent = silent ? "🔇" : "🔊";
  $("btnSound").title = tr("音量", "Volume");
  $("volumeMute").title = silent ? tr("音を出す", "Sound on") : tr("音を消す", "Sound off");
  $("volumeRange").value = silent ? 0 : percent();
  $("volumeNow").textContent = $("volumeRange").value;
}

/**
 * 音量を変え、この端末に覚える。
 * @param {number} volume 音量（%）。
 * @param {boolean} muted 音を消すか（音量は残る）。
 */
function setVolume(volume, muted) {
  sound.set(volume / 100, muted);
  updateSoundButton();
  store.set("volume", volume);
  store.set("muted", muted);
}

/** 音量の調整を、音のボタンの下に出す（画面の外にはみ出さないようにする）。 */
function openVolume() {
  const panel = $("volume"),
    button = $("btnSound").getBoundingClientRect();
  panel.hidden = false;
  const left = button.left + (button.width - panel.offsetWidth) / 2;
  panel.style.left = `${Math.max(8, Math.min(left, innerWidth - panel.offsetWidth - 8))}px`;
  panel.style.top = `${button.bottom + 6}px`;
  $("btnSound").setAttribute("aria-expanded", "true");
}

/** 音量の調整をしまう。 */
function closeVolume() {
  if ($("volume").contains(document.activeElement)) document.activeElement.blur(); // 残っていると、本体のキーを打てない
  $("volume").hidden = true;
  $("btnSound").setAttribute("aria-expanded", "false");
}

onClick("btnSound", () => {
  unlockSound();
  if ($("volume").hidden) openVolume();
  else closeVolume();
});

onClick("volumeMute", () => {
  const silent = sound.muted || !sound.volume;
  setVolume(percent() || DefaultVolume, !silent);
});

$("volumeRange").addEventListener("input", () => setVolume(+$("volumeRange").value, false));
// 動かし終えたら離れる（そのまま PC のキーボードで打てるように）。矢印キーで動かしているときは、そのままにする。
$("volumeRange").addEventListener("pointerup", () => $("volumeRange").blur());

// ほかの所を押す、Esc を押す、ウィンドウの大きさを変えると、しまう。
document.addEventListener(
  "pointerdown",
  e => {
    if (!$("volume").hidden && !$("volume").contains(e.target) && !$("btnSound").contains(e.target)) closeVolume();
  },
  true,
);
$("volume").addEventListener("keydown", e => e.key === "Escape" && closeVolume());
window.addEventListener("resize", closeVolume);

/**
 * 音量と、音を消していたかを、前に開いたときに合わせる（起動のとき）。
 * @returns {Promise<void>}
 */
export async function openSound() {
  sound.set(((await store.get("volume")) ?? DefaultVolume) / 100, !!(await store.get("muted")));
  updateSoundButton();
}
