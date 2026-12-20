// SPDX-License-Identifier: GPL-2.0-or-later
// PC-E500 のケース：色、液晶や枠の位置、キーの並び（Windows 版の PocketLayout.cs と同じ。実機の写真から測ったもの）。
// 描き方は casedraw.js にある。座標はケースの絵の単位（幅 775）。

// ---- 色 ----------------------------------------------------------------------------------------
/**
 * 色を作る。
 * @param {number} r 赤（0〜255）。
 * @param {number} g 緑（0〜255）。
 * @param {number} b 青（0〜255）。
 * @returns {{r: number, g: number, b: number}}
 */
export const rgb = (r, g, b) => ({ r, g, b });

/**
 * 色を canvas の fillStyle などに渡す文字列にする。
 * @param {{r: number, g: number, b: number}} c 色。
 * @returns {string} "rgb(r,g,b)"。
 */
export const css = c => `rgb(${c.r},${c.g},${c.b})`;

/**
 * 色を明るく（正）または暗く（負）する。
 * @param {{r: number, g: number, b: number}} c 元の色。
 * @param {number} a −1〜1。正なら白へ a の割合だけ近づけ、負なら各成分を (1＋a) 倍にする。
 * @returns {{r: number, g: number, b: number}} 新しい色（各成分は 0〜255 の整数）。
 */
export function shade(c, a) {
  const f = v => Math.max(0, Math.min(255, Math.round(a >= 0 ? v + (255 - v) * a : v * (1 + a))));
  return rgb(f(c.r), f(c.g), f(c.b));
}

/** PC-E500 の外観。 */
export const Look = {
  body: rgb(109, 113, 119),
  bodyLow: rgb(97, 100, 105),
  bezel: rgb(100, 97, 98),
  bezelLines: rgb(165, 170, 176),
  letter: rgb(36, 41, 51),
  pf: rgb(92, 102, 118),
  small: rgb(76, 91, 114),
  fn: rgb(35, 41, 46),
  num: rgb(32, 34, 39),
  name: rgb(240, 242, 244),
  legend: rgb(246, 236, 209),
  function: rgb(225, 211, 193),
  pfLabel: rgb(190, 255, 239),
  numLegend: rgb(141, 161, 192),
  marks: rgb(228, 228, 224),
  science: rgb(242, 231, 199),
  green: rgb(90, 184, 188),
  gold: rgb(229, 218, 188),
  red: rgb(233, 126, 132),
  functions: ["BASIC", "電卓", "行列", "統計", "ｴﾝｼﾞﾆｱ ｿﾌﾄｳｪｱ"],
  functionsEnglish: ["BASIC", "CALC", "MATRIX", "STAT", "ENG"],
};

export const Lettering = rgb(244, 244, 240), // キーの上面の文字（金のキーのほか）
  Pressed = rgb(104, 147, 128); // 押しているキーの上面

/** 液晶のガラスの上端と下端の色（縦のグラデーション）。 */
export const GlassTop = rgb(185, 211, 164),
  GlassBottom = rgb(158, 186, 146);

export const Ink = rgb(48, 74, 60), // 点いているドットと表示シンボルの色
  Ghost = rgb(138, 167, 132), // 消えている表示シンボルと電池の印の色
  Glass = rgb(175, 201, 158); // 電池の印の上に描く BATT の文字の色

// ---- 位置 --------------------------------------------------------------------------------------
/** ケースの絵の大きさ（ケースの絵の単位）。 */
export const CaseWidth = 775,
  CaseHeight = 400;

/** ケースの外形。 */
export const Outline = { x: 8, y: 13, w: 759, h: 374 };
/** 液晶のガラス（表示シンボルを含む）。 */
export const LcdRegion = { x: 72, y: 89, w: 381, h: 95 };
/** 液晶の 240×32 ドットが並ぶ範囲。 */
export const DotRegion = { x: 79.3, y: 112.5, w: 367.7, h: 67 };
/** 液晶の周りの黒い枠。 */
export const Bezel = { x: 33, y: 77, w: 456, h: 118 };
/** ◀・▶ のキーを囲む「PLAY BACK」の枠。 */
export const TransportFrame = { x: 373.4, y: 348, w: 71, h: 29 };

// ---- キー ---------------------------------------------------------------------------------------
// style 0 文字、1 PF、2 金（SHIFT・2ndF）、3 緑（MENU・BASIC）、4 ENTER、5 赤（C·CE）、6 数字、7 RESET、8 小、9 関数
export const Style = {
  Letter: 0,
  Pf: 1,
  Gold: 2,
  Green: 3,
  Enter: 4,
  Red: 5,
  Number: 6,
  Reset: 7,
  Small: 8,
  Function: 9,
};
/** キーの右下に描くカナの記号（キーの id → 記号）。 */
const Marks = { "(": "「", ")": "」", ",": "、", ".": "。", "+": "・" };
/** ÷・× のキーの右に小さく描く文字（キーの id → 文字）。 */
const Minor = { "/": "/", "*": "*" };

/**
 * PC-E500 のキーの並び（位置、大きさ、印字、色の種類）を作る。
 * @param {boolean} [english=false] 英語の印字にするか（PF キーの上が英語、カナのキーが ANS、かなの印字なし、G の上が \）。
 * @returns {{id: string, label: string, x: number, y: number, w: number, h: number, shift: string, extra: string,
 *   style: number, lower: string, minor: string}[]} キーごとに、id：キーの名前（keyboard.js の Matrix の名前、
 *   RESET はリセットボタン）、label：上面の文字、x・y・w・h：上面の範囲（ケースの絵の単位）、shift：キーの上の
 *   印字（SHIFT・2ndF で入るもの）、extra：もう 1 つの印字（PF キーの上の名前、数字のキーの上のメモリーなど）、
 *   style：Style の値、lower：右下のカナの記号、minor：右に小さく描く文字。
 */
export function keysE500(english = false) {
  const keys = [],
    functions = english ? Look.functionsEnglish : Look.functions;
  const add = (id, label, x, y, w, h, shift = "", extra = "", style = 0) =>
    keys.push({
      id,
      label,
      x,
      y,
      w,
      h,
      shift,
      extra,
      style,
      lower: english ? "" : (Marks[id] ?? ""),
      minor: Minor[id] ?? "",
    });
  const shifts = ["!", '"', "#", "$", "%", "&", "'", "<", ">", "@"];
  const zRow = ["Z", "X", "C", "V", "B", "N", "M", ",", ";"];
  const aShifts = ["[", "]", "{", "}", english ? "\\" : "¥", "¦", "~", "_", "^"];
  const sci = [
    ["HYP", "SIN", "COS", "TAN", "FSE", "C-CE"],
    ["HEX", "DEG", "LN", "LOG", "1/x", "STAT"],
    ["EXP", "^", "SQRT", "x²", "(", ")"],
  ];
  const sciLabels = [
    ["hyp", "sin", "cos", "tan", "FSE", "C·CE"],
    ["→HEX", "→DEG", "ln", "log", "1/x", "↕"],
    ["EXP", "yˣ", "√", "x²", "(", ")"],
  ];
  const sciLegends = [
    ["archyp", "sin⁻¹", "cos⁻¹", "tan⁻¹", "TAB", "CA"],
    ["→DEC", "→D.MS", "eˣ", "10ˣ", "→rθ", "TITLE"],
    ["π", "x√y", "³√", "%", "→xy", "n!"],
  ];
  const numeric = [
    ["7", "8", "9", "/", "DEL"],
    ["4", "5", "6", "*", "BS"],
    ["1", "2", "3", "-", "INS"],
    ["0", "+/-", ".", "+", "="],
  ];
  const numLabels = [
    ["7", "8", "9", "÷", "DEL"],
    ["4", "5", "6", "×", "BS"],
    ["1", "2", "3", "−", "INS"],
    ["0", "+/−", "•", "+", "="],
  ];
  const memory = ["x→M", "RM", "M+", ""];
  add("TEXT", "↕", 25, 216, 27.5, 17, "", "", 8);
  for (let i = 0; i < 5; i++)
    add("F" + (i + 1), "PF" + (i + 1), 73.4 + i * 77.65, 216, 65.5, 16.5, "", functions[i], 1);
  add("2ndF", "2ndF", 462.5, 214.5, 27, 17.5, "", "", 2);
  add("MENU", "MENU", 25, 250.5, 27.5, 18, "CAL", "", 3);
  add("BASIC", "BASIC", 25, 285.5, 27.5, 18.5, "AER", "", 3);
  add("RESET", "", 61.8, 288.4, 12.6, 12, "", "", 7); // 中心は BASIC と A のキーの間の真ん中
  add("OFF", "OFF", 26.6, 320, 28, 20, "", "", 8);
  add("ON/BRK", "ON", 67, 320, 26, 20, "BREAK", "", 8);
  add("SHIFT", "SHIFT", 27.5, 356, 36.5, 19.6, "", "", 2);
  for (let i = 0; i < 10; i++) add("QWERTYUIOP"[i], "QWERTYUIOP"[i], 73.4 + i * 38.89, 248, 28.2, 21, shifts[i]);
  for (let i = 0; i < 9; i++) add("ASDFGHJKL"[i], "ASDFGHJKL"[i], 83.75 + i * 38.75, 284, 28, 20.5, aShifts[i]);
  for (let i = 0; i < 9; i++)
    add(zRow[i], zRow[i], 104.7 + i * 38.8, 320, 26.5, 20, i === 7 ? "?" : i === 8 ? ":" : "");
  add("STO", "STO", 462.5, 248, 26.5, 20, "", "", 8);
  add("RCL", "RCL", 453.75, 284, 35.25, 20, english ? "" : "ANS", "", 8);
  add("ENTER", "↵", 454.7, 318.4, 35.3, 57.6, "P↔NP", "", 4);
  add("CTRL", "CTRL", 95.3, 356, 35.7, 19.6, "", "", 8);
  add("CAPS", "CAPS", 143.75, 356, 26.3, 19.6, english ? "" : "小文字", "", 8);
  add("KANA", english ? "ANS" : "カナ", 182.8, 356, 26.3, 19.6, english ? "" : "ー", "", 8);
  add("SPACE", "SPACE", 221, 355, 67, 20.5);
  add("DOWN", "↓", 299, 356, 26, 19.6, "", "", 8);
  add("UP", "↑", 337.5, 356, 25.5, 19.6, "", "", 8);
  add("LEFT", "◀", 376.6, 356, 26.4, 19.6, "", "", 8);
  add("RIGHT", "▶", 415.6, 356, 25.4, 19.6, "", "", 8);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 6; c++)
      add(
        sci[r][c],
        sciLabels[r][c],
        512 + c * 41.6,
        97 + r * 35.5,
        29,
        18,
        sciLegends[r][c],
        "",
        r === 0 && c === 5 ? 5 : 9,
      );
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 5; c++)
      add(
        numeric[r][c],
        numLabels[r][c],
        513.3 + c * 50.15,
        219.3 + r * 43,
        36,
        26,
        r === 3 && c === 2 ? "DRG" : "",
        c === 4 ? memory[r] : "",
        6,
      );
  return keys;
}

/**
 * キーの当たりの範囲（キーの上の印字まで含む）。
 * @param {{x: number, y: number, w: number, h: number}} k キー（keysE500() の要素）。
 * @returns {{x: number, y: number, w: number, h: number}} ケースの絵の単位の範囲（左右 12、上 17、下 6 広げたもの）。
 */
export const keyArea = k => ({ x: k.x - 12, y: k.y - 17, w: k.w + 24, h: k.h + 23 });
