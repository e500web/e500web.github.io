// SPDX-License-Identifier: GPL-2.0-or-later
// コントローラー（ゲームパッド）のボタンを読む。どの本体のキーにするかは bindings.js。
import { tr } from "./lang.js";

/** 並びの決まったパッド（mapping が "standard"）の、ボタンの番号ごとの名前。 */
const StandardButtons = [
  ...["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "Back", "Start", "LS", "RS"],
  ...["Up", "Down", "Left", "Right", "Home"],
];
const Directions = ["Up", "Down", "Left", "Right"],
  LeftStick = Directions.map(d => "LStick" + d),
  RightStick = Directions.map(d => "RStick" + d);
/** スティックとトリガーを押したとみなす深さ。 */
const Threshold = 0.5;
/** 並びの決まっていないパッドで、十字キーが入る軸の番号。 */
const HatAxis = 9;

/**
 * つながっているパッド。
 * @returns {Gamepad[]} 使えないブラウザでは空。
 */
export function connectedPads() {
  try {
    return [...(navigator.getGamepads?.() ?? [])].filter(pad => pad?.connected);
  } catch {
    return []; // 埋め込まれたページなどで禁じられている
  }
}

/**
 * パッドにあるボタンの名前（割り当ての画面に出す順）。
 * @param {Gamepad | undefined} pad パッド（なければ、並びの決まったパッドとして答える）。
 * @returns {string[]} 並びの決まったパッドは "A"・"Up"・"LStickUp" など、ほかは "Button1" など。
 */
export function controlsOf(pad) {
  if (!pad || pad.mapping === "standard")
    return [...Directions, ...LeftStick, ...StandardButtons.filter(b => !Directions.includes(b)), ...RightStick];
  return [...Directions, ...LeftStick, ...pad.buttons.map((_, i) => `Button${i + 1}`)];
}

/**
 * 画面に出す、ボタンの名前。
 * @param {string} name controlsOf() の名前。
 * @returns {string}
 */
export function controlLabel(name) {
  const arrow = { Up: "↑", Down: "↓", Left: "←", Right: "→" };
  if (name in arrow) return tr("十字キー ", "D-pad ") + arrow[name];
  const [, side, direction] = /^([LR])Stick(.+)$/.exec(name) ?? [];
  if (side)
    return (side === "L" ? tr("左スティック ", "L stick ") : tr("右スティック ", "R stick ")) + arrow[direction];
  if (name.startsWith("Button")) return tr("ボタン ", "Button ") + name.slice(6);
  const pressed = {
    LS: tr("左スティックを押す", "L stick press"),
    RS: tr("右スティックを押す", "R stick press"),
  };
  return pressed[name] ?? name;
}

/**
 * いま押しているボタン（倒しているスティックを含む）。
 * @param {Gamepad} pad パッド。
 * @returns {Set<string>} controlsOf() の名前。
 */
export function pressedControls(pad) {
  const pressed = new Set(),
    standard = pad.mapping === "standard";
  pad.buttons.forEach((button, i) => {
    const name = standard ? StandardButtons[i] : `Button${i + 1}`;
    if (name && (button.pressed || button.value > Threshold)) pressed.add(name);
  });
  const stick = ([up, down, left, right], x = 0, y = 0) => {
    if (y < -Threshold) pressed.add(up);
    if (y > Threshold) pressed.add(down);
    if (x < -Threshold) pressed.add(left);
    if (x > Threshold) pressed.add(right);
  };
  stick(LeftStick, pad.axes[0], pad.axes[1]);
  if (standard) stick(RightStick, pad.axes[2], pad.axes[3]);
  else hat(pad.axes[HatAxis]).forEach(name => pressed.add(name));
  return pressed;
}

/**
 * 軸 1 つで届く十字キーの向き。上から時計回りに -1、-5/7、…、1 の 8 通りで、離すとこの範囲の外か中途半端な値になる。
 * @param {number | undefined} value 軸の値。
 * @returns {string[]} 押している向き（斜めは 2 つ）。
 */
function hat(value) {
  const step = ((value ?? 9) + 1) * 3.5,
    turn = Math.round(step);
  if (turn < 0 || turn > 7 || Math.abs(step - turn) > 0.15) return [];
  return [["Up"], ["Up", "Right"], ["Right"], ["Down", "Right"], ["Down"], ["Down", "Left"], ["Left"], ["Up", "Left"]][
    turn
  ];
}
