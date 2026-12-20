// SPDX-License-Identifier: GPL-2.0-or-later
// 「ゲーム」の表示で画面の下に出す、十字キーと 4 つのボタン（#touchPad）。コントローラーの十字キーと A・B・X・Y の
// 代わりで、どの本体のキーになるかも「キーの割り当て」のコントローラーと同じ。本体に送るのは controls.js の pollPads()。
import { keyLabel, splitBinding } from "../bindings.js";
import { $ } from "./dom.js";
import { bindings } from "./keysettings.js";

/** 十字キーの真ん中の、どの向きでもない範囲（十字キーの半径に対する割合）。 */
const DeadZone = 0.2;
/** ななめ（2 つの向き）とみなす範囲：短い方の成分が、長い方のこの割合を超えたとき（上下左右とななめが同じ広さになる）。 */
const Diagonal = Math.tan(Math.PI / 8);

/** 触っている指 → 押しているボタンの名前（gamepad.js の controlsOf() と同じ名前）。 */
const fingers = new Map();
/** 前に touchControls() を呼んでから押されたボタン（1 フレームより短く触ったものも落とさないため）。 */
const tapped = new Set();

/**
 * 画面のボタンで、いま押しているもの（前に呼んでから押して離したものを含む）。
 * @returns {string[]} ボタンの名前。
 */
export function touchControls() {
  const pressed = [...tapped, ...[...fingers.values()].flat()];
  tapped.clear();
  return pressed;
}

/**
 * 十字キーの、触っている位置の向き。
 * @param {number} x 中心からの横の位置（右が正。十字キーの半径を 1 とする）。
 * @param {number} y 中心からの縦の位置（下が正）。
 * @returns {string[]} "Up"・"Down"・"Left"・"Right"（ななめは 2 つ、真ん中は空）。
 */
function directions(x, y) {
  const across = Math.abs(x),
    along = Math.abs(y),
    found = [];
  if (Math.hypot(x, y) < DeadZone) return found;
  if (along > across * Diagonal) found.push(y < 0 ? "Up" : "Down");
  if (across > along * Diagonal) found.push(x < 0 ? "Left" : "Right");
  return found;
}

/**
 * 触っている位置にいちばん近いボタン（ボタンの間を触っても、どれかを押したことになる）。
 * @param {PointerEvent} e
 * @returns {string[]} ボタンの名前 1 つ。
 */
function nearestButton(e) {
  const distance = element => {
    const r = element.getBoundingClientRect();
    return Math.hypot(e.clientX - (r.x + r.width / 2), e.clientY - (r.y + r.height / 2));
  };
  const [nearest] = [...$("padButtons").children].sort((a, b) => distance(a) - distance(b));
  return [nearest.dataset.control];
}

/** 押しているボタンに色を付ける。 */
function showPressed() {
  const pressed = new Set([...fingers.values()].flat());
  for (const element of $("touchPad").querySelectorAll("[data-control]"))
    element.classList.toggle("pressed", pressed.has(element.dataset.control));
}

/**
 * 指の押しているボタンを変える。
 * @param {number} finger PointerEvent.pointerId。
 * @param {string[] | null} controls ボタンの名前（離したら null）。
 */
function press(finger, controls) {
  const before = fingers.get(finger) ?? [],
    added = (controls ?? []).filter(control => !before.includes(control));
  if (controls) fingers.set(finger, controls);
  else fingers.delete(finger);
  for (const control of added) tapped.add(control);
  if (added.length) navigator.vibrate?.(8);
  showPressed();
}

/**
 * 指で触っている間、find() の答えるボタンを押す。指をすべらせると、ほかのボタンに移る。
 * @param {HTMLElement} area 触れる範囲。
 * @param {(e: PointerEvent) => string[]} find 触っている位置のボタン。
 */
function listen(area, find) {
  area.addEventListener("pointerdown", e => {
    e.preventDefault();
    document.activeElement?.blur(); // 表示の選択欄などに残っていると、本体に送られない
    try {
      area.setPointerCapture(e.pointerId);
    } catch {}
    press(e.pointerId, find(e));
  });
  area.addEventListener("pointermove", e => {
    if (fingers.has(e.pointerId)) press(e.pointerId, find(e));
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    area.addEventListener(type, e => fingers.has(e.pointerId) && press(e.pointerId, null));
}

listen($("padCross"), e => {
  const r = $("padCross").getBoundingClientRect(),
    radius = r.width / 2;
  return directions((e.clientX - r.x - radius) / radius, (e.clientY - r.y - radius) / radius);
});
listen($("padButtons"), nearestButton);
$("touchPad").addEventListener("contextmenu", e => e.preventDefault());

/** 指をすべて離したことにする（表示を変えたとき、ページを離れたとき）。 */
export function releaseTouchPad() {
  fingers.clear();
  tapped.clear();
  showPressed();
}
window.addEventListener("blur", releaseTouchPad);
document.addEventListener("visibilitychange", releaseTouchPad);

/** 4 つのボタンの下の文字を、いまの割り当ての本体のキーに合わせる（毎フレーム呼ぶ）。 */
export function updateTouchPad() {
  if ($("touchPad").hidden) return;
  for (const element of $("padButtons").children) {
    const { modifier, key } = splitBinding(bindings.pad[element.dataset.control] ?? ""),
      label = (modifier && modifier + "+") + (key && keyLabel(key));
    if (element.lastElementChild.textContent !== label) element.lastElementChild.textContent = label;
  }
}
