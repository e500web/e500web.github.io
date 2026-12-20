// SPDX-License-Identifier: GPL-2.0-or-later
// PC-E500 のケース、キー、液晶のガラスと表示シンボルを canvas に描く（Windows 版の PocketView.cs にあたる）。
// 何をどこに描くかは layout.js にある。座標はケースの絵の単位（幅 775）。
import {
  Bezel,
  DotRegion,
  Ghost,
  Glass,
  GlassBottom,
  GlassTop,
  Ink,
  LcdRegion,
  Lettering,
  Look,
  Outline,
  Pressed,
  Style,
  TransportFrame,
  css,
  rgb,
  shade,
} from "./layout.js";

// ---- 文字と図形 --------------------------------------------------------------------------------
const Font = '"Arial Narrow","Roboto Condensed","Helvetica Neue",Arial,"Hiragino Sans","Noto Sans JP",sans-serif';

/**
 * 角の丸い四角の道を作る（塗る・線を引くのは呼ぶ側）。roundRect のないブラウザでは角の丸くない四角。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {number} x 左。
 * @param {number} y 上。
 * @param {number} w 幅。
 * @param {number} h 高さ。
 * @param {number} r 角の半径。
 */
function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h);
}

/**
 * 縦のグラデーションを作る。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {number} y0 始まりの y（割合 0 の位置）。
 * @param {number} y1 終わりの y（割合 1 の位置）。
 * @param {[number, {r: number, g: number, b: number}][]} stops [割合（0〜1）, 色] の並び。
 * @returns {CanvasGradient}
 */
function vgrad(g, y0, y1, stops) {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  for (const [at, c] of stops) gr.addColorStop(at, css(c));
  return gr;
}

/**
 * 文字を、中心 (x, y)・大文字の高さ cap で、横を squeeze 倍にして描く（most を超えるなら縮める）。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {string} s 文字列。空なら何もしない。
 * @param {number} x 中心の x。
 * @param {number} y 中心の y。
 * @param {number} cap 大文字の高さ（フォントの大きさは cap / 0.72）。
 * @param {string | {r: number, g: number, b: number}} colour 色（css の文字列か色）。
 * @param {number} [squeeze=1] 横の倍率。
 * @param {number} [most=Infinity] 幅の上限。超えるなら横をさらに縮めてこの幅にする。
 * @param {boolean} [bold=true] 太字にするか。
 */
export function text(g, s, x, y, cap, colour, squeeze = 1, most = Infinity, bold = true) {
  if (!s) return;
  const size = cap / 0.72;
  g.save();
  g.font = `${bold ? "bold " : ""}${size}px ${Font}`;
  g.fillStyle = typeof colour === "string" ? colour : css(colour);
  g.textAlign = "center";
  g.textBaseline = "middle";
  const w = g.measureText(s).width * squeeze;
  const sx = w > most ? (squeeze * most) / w : squeeze;
  g.translate(x, y + cap * 0.06);
  g.scale(sx, 1);
  g.fillText(s, 0, 0);
  g.restore();
}

/**
 * 文字を範囲 [left, right]×[top, bottom] に合わせて描く。
 * 大文字の高さを bottom − top にし、横は幅がちょうど right − left になるよう伸び縮みさせる。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {string} s 文字列。
 * @param {number} left 左端。
 * @param {number} right 右端。
 * @param {number} top 大文字の上端。
 * @param {number} bottom ベースライン。
 * @param {{r: number, g: number, b: number}} colour 色。
 * @param {boolean} [bold=false] 太字にするか。
 */
function lettering(g, s, left, right, top, bottom, colour, bold = false) {
  const cap = bottom - top,
    size = cap / 0.72;
  g.save();
  g.font = `${bold ? "bold " : ""}${size}px ${Font}`;
  g.fillStyle = css(colour);
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
  const w = g.measureText(s).width;
  g.translate(left, bottom);
  g.scale((right - left) / w, 1);
  g.fillText(s, 0, 0);
  g.restore();
}

/**
 * 三角形を塗る。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {{r: number, g: number, b: number}} colour 色。
 * @param {[number, number]} a 頂点。
 * @param {[number, number]} b 頂点。
 * @param {[number, number]} c 頂点。
 */
function tri(g, colour, a, b, c) {
  g.fillStyle = css(colour);
  g.beginPath();
  g.moveTo(...a);
  g.lineTo(...b);
  g.lineTo(...c);
  g.closePath();
  g.fill();
}

/**
 * 点を順に結ぶ折れ線を引く。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {{r: number, g: number, b: number}} colour 色。
 * @param {number} width 線の太さ。
 * @param {[number, number][]} pts 点の並び（2 つ以上）。
 */
function lines(g, colour, width, pts) {
  g.strokeStyle = css(colour);
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(...pts[0]);
  for (const p of pts.slice(1)) g.lineTo(...p);
  g.stroke();
}

// ---- ケース ------------------------------------------------------------------------------------
/**
 * ケース全体（キーを含む）を描く。液晶のガラスとドットは描かない（drawGlass・drawSymbols と screen.js が描く）。
 * @param {CanvasRenderingContext2D} g 描く先（ケースの絵の単位で描けるよう変換を設定しておく）。
 * @param {object[]} keys keysE500() のキー。
 */
export function drawCase(g, keys) {
  const outline = Outline,
    body = Look.body,
    low = Look.bodyLow;
  roundRect(g, outline.x, outline.y, outline.w, outline.h, 12);
  g.fillStyle = css(shade(low, -0.4));
  g.fill();
  roundRect(g, outline.x + 0.8, outline.y + 0.4, outline.w - 1.6, outline.h - 1.8, 11);
  g.fillStyle = vgrad(g, outline.y, outline.y + outline.h, [
    [0, body],
    [0.6, shade(body, -0.03)],
    [1, low],
  ]);
  g.fill();
  drawBand(g, outline, body);
  // 液晶の黒い枠と、両端の罫線。
  const bezel = Bezel;
  roundRect(g, bezel.x - 0.6, bezel.y - 0.6, bezel.w + 1.2, bezel.h + 1.8, 5);
  g.fillStyle = css(shade(body, 0.12));
  g.fill();
  roundRect(g, bezel.x, bezel.y, bezel.w, bezel.h, 4.5);
  g.fillStyle = vgrad(g, bezel.y, bezel.y + bezel.h, [
    [0, shade(Look.bezel, -0.1)],
    [1, Look.bezel],
  ]);
  g.fill();
  g.strokeStyle = css(shade(Look.bezel, -0.55));
  g.lineWidth = 0.8;
  g.stroke();
  const lcd = LcdRegion;
  for (let i = 0; i < 7; i++) {
    const y = 114 + i * 10.15;
    lines(g, Look.bezelLines, 0.9, [
      [bezel.x + 1.5, y],
      [lcd.x - 2, y],
    ]);
    lines(g, Look.bezelLines, 0.9, [
      [lcd.x + lcd.w + 2, y],
      [bezel.x + bezel.w - 1.5, y],
    ]);
  }
  roundRect(g, lcd.x - 1, lcd.y - 1, lcd.w + 2, lcd.h + 2, 2.5);
  g.fillStyle = css(shade(Look.bezel, -0.6));
  g.fill();
  // 6 桁ごとの小さな印。
  const dots = DotRegion,
    dotW = dots.w / 240;
  g.fillStyle = "rgb(196,198,194)";
  for (let i = 0; i < 40; i++) g.fillRect(dots.x + (6 * i + 2.5) * dotW, lcd.y + lcd.h + 3.8, dotW * 1.1, 1.1);
  // キーボードは 2 つに分かれ、ケースは PF キーの下で段になる。
  ridge(g, body, [498, 60], [498, 386]);
  ridge(g, body, [498, 199], [766, 199]);
  drawTransportFrame(g);
  for (const k of keys) drawKey(g, k, false);
}

/**
 * 段の線（a から b）：暗い線と、その下か右に明るい線。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {{r: number, g: number, b: number}} body ケースの色。
 * @param {[number, number]} a 始まり。
 * @param {[number, number]} b 終わり（a と同じ y なら横の線、でなければ縦の線とみなす）。
 */
function ridge(g, body, a, b) {
  const across = a[1] === b[1],
    [dx, dy] = across ? [0, 1] : [1, 0];
  lines(g, shade(body, -0.32), 1, [a, b]);
  lines(g, shade(body, 0.16), 0.8, [
    [a[0] + dx, a[1] + dy],
    [b[0] + dx, b[1] + dy],
  ]);
}

// SHARP のロゴ。Windows 版の CaseArt.Sharp（PC-E500 の形の 6 台の写真から）。高さ 100、幅 715.5 の輪郭。
const SharpPath =
  "M4.1,15.4 1.9,19.6 0.4,25.4 2.1,34.2 5.8,41.2 14.2,48.2 25.8,53.3 36.6,56.7 93.1,67.0 99.3,70.5 100.9,72.5 101.5,75.0 100.4,78.3 96.7,81.1 " +
  "89.5,82.8 83.2,82.8 62.1,79.7 50.0,77.0 33.5,72.1 16.4,65.4 12.0,65.0 8.5,67.1 0.7,81.2 0.0,86.2 2.6,89.2 28.5,97.6 39.7,99.5 110.1,99.6 " +
  "117.7,98.7 124.4,95.5 132.0,90.3 137.7,83.3 139.9,77.9 141.0,72.5 139.8,63.3 135.0,54.2 126.2,47.2 117.7,42.9 102.0,38.5 51.8,29.5 44.7,26.4 " +
  "42.8,24.6 42.0,22.1 43.0,18.5 47.4,16.6 68.4,16.7 88.6,20.0 107.9,24.9 120.9,29.1 126.2,29.5 128.9,27.5 134.5,13.3 134.7,8.3 132.5,5.8 " +
  "120.0,2.3 107.0,0.0 32.6,0.1 26.3,1.1 15.1,5.4 8.4,10.4ZM148.1,2.2 147.3,5.4 147.3,92.1 147.9,95.8 149.3,97.9 153.6,99.1 173.8,99.2 " +
  "178.7,98.7 180.7,97.7 182.2,93.7 182.5,62.1 184.5,59.8 189.9,59.2 232.5,59.2 241.9,60.3 243.6,61.7 244.5,64.6 244.3,87.9 244.8,94.2 " +
  "246.2,97.3 248.6,98.7 251.7,99.2 275.0,99.1 278.3,97.8 279.1,94.6 278.8,3.4 277.5,1.6 273.3,0.4 251.7,0.4 247.7,0.9 245.8,1.9 244.1,8.3 " +
  "244.0,34.6 242.3,37.0 238.7,37.5 195.3,37.5 185.0,36.7 182.8,35.0 182.0,31.7 181.8,7.5 181.1,3.8 179.8,1.9 175.1,0.5 154.9,0.4 " +
  "150.5,1.0ZM284.1,95.0 284.8,97.8 287.2,99.1 303.7,99.2 306.9,98.6 310.1,95.8 318.8,80.8 321.2,78.5 323.9,77.3 376.8,77.1 381.3,77.7 " +
  "384.8,79.7 395.5,95.8 399.6,98.9 405.5,99.6 433.7,99.6 436.8,99.0 438.1,97.1 436.0,91.2 384.0,4.2 381.3,2.0 377.2,1.0 356.2,0.4 342.3,1.2 " +
  "339.6,2.0 337.8,3.8 293.3,79.2 285.7,90.4ZM351.3,27.0 353.5,26.8 355.9,28.8 367.9,48.8 369.4,52.5 367.8,54.8 364.7,55.4 346.8,55.4 " +
  "339.2,54.8 337.3,53.7 336.9,51.7 338.4,47.9ZM442.7,2.2 441.8,5.8 441.4,54.2 441.8,94.2 442.3,96.6 443.7,98.4 450.3,99.6 470.9,99.6 " +
  "474.5,99.1 476.1,97.8 476.7,94.6 476.3,39.6 477.1,20.0 478.0,18.0 479.9,16.9 497.4,15.4 518.4,17.1 527.8,20.3 532.3,23.1 534.6,25.8 " +
  "536.2,30.0 536.0,34.2 534.3,37.5 530.5,41.1 525.6,44.1 520.7,45.8 513.5,47.1 500.5,47.0 490.6,45.8 485.3,46.8 482.5,49.2 480.5,53.3 " +
  "480.7,56.2 482.7,59.5 520.7,92.9 528.3,98.6 535.9,99.6 569.5,99.6 575.9,98.5 576.0,96.2 573.1,92.5 541.3,65.8 539.3,62.9 539.6,61.4 " +
  "541.3,60.0 551.1,57.1 563.7,50.7 570.3,44.5 572.4,41.2 574.8,32.9 574.3,24.6 571.0,17.1 562.8,9.2 557.9,6.4 544.0,2.0 528.7,0.0 452.5,0.0 " +
  "444.5,1.0ZM582.9,97.4 584.8,99.0 590.1,99.6 612.1,99.6 615.5,98.5 616.5,96.7 617.0,92.1 616.7,72.9 617.2,68.3 618.9,66.5 641.7,68.3 " +
  "661.4,68.2 679.3,65.0 687.8,62.3 696.8,58.0 707.8,49.2 711.2,45.0 714.1,39.6 715.5,33.3 715.5,28.8 714.1,22.5 711.3,17.1 706.2,11.5 " +
  "697.3,6.2 684.7,2.1 674.4,0.5 596.0,0.0 583.6,1.7 582.3,3.8 581.7,10.4 581.6,89.2ZM617.2,20.0 618.1,18.5 620.2,17.5 631.4,16.3 647.5,16.3 " +
  "658.3,17.3 665.9,20.1 672.1,24.2 675.6,29.2 676.1,33.8 674.0,38.3 670.8,42.0 665.9,45.4 661.0,47.0 652.0,48.3 638.5,48.3 621.5,46.0 " +
  "618.6,44.5 617.2,41.7 616.6,25.8Z";

const SharpWidth = 715.5;
let sharpPath2D = null;

/**
 * 輪郭を left..right、top..bottom に合わせて塗る。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {Path2D} path 輪郭（高さ 100 の座標）。偶奇の規則で塗る。
 * @param {number} width 輪郭の幅（path の座標）。
 * @param {number} left 左端。
 * @param {number} right 右端。
 * @param {number} top 上端。
 * @param {number} bottom 下端。
 * @param {{r: number, g: number, b: number}} colour 色。
 */
function drawArt(g, path, width, left, right, top, bottom, colour) {
  g.save();
  g.translate(left, top);
  g.scale((right - left) / width, (bottom - top) / 100);
  g.fillStyle = css(colour);
  g.fill(path, "evenodd");
  g.restore();
}

/**
 * ケースの上の帯を描く（SHARP のロゴ、POCKET COMPUTER PC-E500、ENGINEER SOFTWARE などの文字）。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {{x: number, y: number, w: number, h: number}} outline ケースの外形（Outline）。
 * @param {{r: number, g: number, b: number}} body ケースの色。
 */
function drawBand(g, outline, body) {
  const top = { x: outline.x + 0.8, y: outline.y + 0.4, w: outline.w - 1.6, h: 34.6 };
  const fill = vgrad(g, top.y, top.y + top.h, [
    [0, shade(body, 0.06)],
    [0.5, body],
    [1, shade(body, -0.05)],
  ]);
  roundRect(g, top.x, top.y, top.w, top.h, 11);
  g.fillStyle = fill;
  g.fill();
  g.fillRect(top.x, top.y + top.h / 2, top.w, top.h / 2);
  g.fillStyle = vgrad(g, 47.5, 57.5, [
    [0, shade(body, -0.35)],
    [0.15, shade(body, -0.18)],
    [1, body],
  ]);
  g.fillRect(top.x, 47.5, top.w, 10);
  lines(g, shade(body, 0.18), 0.8, [
    [top.x + 4, 57.5],
    [top.x + top.w - 4, 57.5],
  ]);
  sharpPath2D ??= new Path2D(SharpPath);
  drawArt(g, sharpPath2D, SharpWidth, 33.6, 130.3, 25.4, 38.9, Look.name);
  lettering(g, "POCKET", 148.4, 187.5, 31.9, 39.5, Look.name);
  lettering(g, "COMPUTER", 192.3, 247, 31.9, 39.5, Look.name);
  lettering(g, "PC-E500", 258.2, 303.3, 31.7, 39.5, Look.name);
  const cream = rgb(218, 208, 174),
    left = 544.5,
    top1 = 20.7;
  for (const [word, from, to] of [
    ["ENGINEER", 0, 84.8],
    ["SOFTWARE", 96.2, 195.5],
  ])
    lettering(g, word, left + from, left + to, top1, top1 + 9.6, cream);
  for (const [word, from, to] of [
    ["SCIENTIFIC", 0.4, 50.7],
    ["CONSTANTS", 56.3, 113.9],
    ["AND", 119.7, 138.3],
    ["FORMULAS", 143.9, 195.5],
  ])
    lettering(g, word, left + from, left + to, top1 + 12.05, top1 + 19.55, cream);
}

/**
 * ◀・▶ のキーを囲む「PLAY BACK」の枠（TransportFrame）と文字を描く。
 * @param {CanvasRenderingContext2D} g 描く先。
 */
function drawTransportFrame(g) {
  const f = TransportFrame,
    x = f.x,
    w = f.w,
    top = f.y,
    bottom = f.y + f.h,
    cap = 6.3,
    words = [0.107, 0.487, 0.514, 0.889];
  lines(g, Look.marks, 1, [
    [x + w * words[0] - 1.5, top],
    [x, top],
    [x, bottom],
    [x + w, bottom],
    [x + w, top],
    [x + w * words[3] + 1.5, top],
  ]);
  lettering(g, "PLAY", x + w * words[0], x + w * words[1], top - cap / 2, top + cap / 2, Look.marks);
  lettering(g, "BACK", x + w * words[2], x + w * words[3], top - cap / 2, top + cap / 2, Look.marks);
}

// ---- キー ---------------------------------------------------------------------------------------
/**
 * キーの上面の色（押していないとき）。
 * @param {{style: number}} k キー。
 * @returns {{r: number, g: number, b: number}} style ごとの Look の色。
 */
function faceOf(k) {
  switch (k.style) {
    case Style.Letter:
      return Look.letter;
    case Style.Pf:
      return Look.pf;
    case Style.Enter:
    case Style.Small:
      return Look.small;
    case Style.Function:
      return Look.fn;
    case Style.Number:
      return Look.num;
    case Style.Gold:
      return Look.gold;
    case Style.Green:
      return Look.green;
    case Style.Red:
      return Look.red;
    default:
      return Look.small;
  }
}

/**
 * キーの上面の文字の色（金のキーは暗い色、ほかは白に近い色）。
 * @param {{style: number}} k キー。
 * @returns {{r: number, g: number, b: number}}
 */
const textOf = k => (k.style === Style.Gold ? shade(Look.gold, -0.76) : Lettering);

/**
 * キーの形の道を作る（ENTER は左上を切り欠いた形）。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {{style: number}} k キー（形を style で決める）。
 * @param {number} x 左。
 * @param {number} y 上。
 * @param {number} w 幅。
 * @param {number} h 高さ。
 * @param {number} r 角の半径（ENTER の形では使わない）。
 */
function keyShape(g, k, x, y, w, h, r) {
  if (k.style !== Style.Enter) {
    roundRect(g, x, y, w, h, r);
    return;
  }
  const notchW = 7.3,
    notchH = h * 0.62;
  g.beginPath();
  g.moveTo(x + notchW, y);
  g.lineTo(x + w, y);
  g.lineTo(x + w, y + h);
  g.lineTo(x, y + h);
  g.lineTo(x, y + notchH);
  g.lineTo(x + notchW, y + notchH);
  g.closePath();
}

/**
 * キーを1つ描く（押していれば面を下げて色を変える）。印字（キーの上）は押しても描き直さない。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {object} k キー（keysE500() の要素）。
 * @param {boolean} down 押している絵にするか。
 * @param {boolean} [legends=true] キーの上の印字と右下のカナの記号も描くか（押したキーを重ねて描くときは false）。
 *   RESET はいつも「RESET」の文字を描く。
 */
export function drawKey(g, k, down, legends = true) {
  if (k.style === Style.Reset) {
    drawReset(g, k, down);
    return;
  }
  if (legends) drawLegends(g, k);
  const side = Math.max(1.6, Math.min(2.8, k.h * 0.12)),
    radius = k.style === Style.Number ? 3 : 2.2,
    sink = down ? side * 0.7 : 0;
  const face = down ? Pressed : faceOf(k);
  // 影、キーの側面、上面の順に重ねる。押したときは上面だけ下げる。
  keyShape(g, k, k.x - 0.5, k.y + 0.6, k.w + 1, k.h + 0.6, radius + 0.5);
  g.fillStyle = "rgba(0,0,0,0.35)";
  g.fill();
  keyShape(g, k, k.x, k.y, k.w, k.h, radius);
  g.fillStyle = css(shade(face, -0.42));
  g.fill();
  g.strokeStyle = css(shade(face, -0.62));
  g.lineWidth = 0.5;
  g.stroke();
  const tx = k.x + 0.5,
    ty = k.y + 0.3 + sink,
    tw = k.w - 1,
    th = k.h - side - 0.3;
  keyShape(g, k, tx, ty, tw, th, radius);
  g.fillStyle = vgrad(g, ty, ty + th, [
    [0, shade(face, 0.14)],
    [0.25, shade(face, 0.04)],
    [1, shade(face, -0.04)],
  ]);
  g.fill();
  drawKeyLabel(g, k, tx, ty, tw, th);
  if (k.lower && legends) drawKanaMark(g, k.lower, k);
}

/**
 * キーの上面（左上 tx, ty、幅 tw、高さ th）に、キーの名前を描く（記号は線と三角で描く）。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {object} k キー（label・minor・style を使う）。
 * @param {number} tx 上面の左。
 * @param {number} ty 上面の上。
 * @param {number} tw 上面の幅。
 * @param {number} th 上面の高さ。
 */
function drawKeyLabel(g, k, tx, ty, tw, th) {
  const colour = textOf(k),
    cx = tx + tw / 2,
    cy = ty + th / 2;
  switch (k.label) {
    case "↵": {
      const sx = tw / 37,
        sy = th / 50,
        x = tx + tw * 0.64,
        y = ty + th * 0.14,
        P = (dx, dy) => [x + dx * sx, y + dy * sy];
      lines(g, colour, 1.1, [
        P(0, 0),
        P(0, 25),
        P(-9, 25),
        P(-9, 19.5),
        P(-17, 28.5),
        P(-9, 37.5),
        P(-9, 32),
        P(6, 32),
        P(6, 0),
        P(0, 0),
      ]);
      break;
    }
    case "↕": {
      const half = th * 0.32,
        tall = th * 0.3,
        gap = th * 0.03;
      tri(g, colour, [cx, cy - gap - tall], [cx + half, cy - gap], [cx - half, cy - gap]);
      tri(g, colour, [cx - half, cy + gap], [cx + half, cy + gap], [cx, cy + gap + tall]);
      break;
    }
    case "◀":
    case "▶": {
      const a = th * 0.36,
        b = th * 0.3;
      if (k.label === "◀") tri(g, colour, [cx - a, cy], [cx + a * 0.8, cy - b], [cx + a * 0.8, cy + b]);
      else tri(g, colour, [cx + a, cy], [cx - a * 0.8, cy - b], [cx - a * 0.8, cy + b]);
      break;
    }
    case "↓":
    case "↑": {
      const up = k.label === "↑",
        size = Math.min(th * 0.62, tw * 0.4),
        half = size / 2,
        shaft = size * 0.12,
        head = size * 0.42,
        wing = size * 0.3,
        dir = up ? -1 : 1;
      g.fillStyle = css(colour);
      g.fillRect(cx - shaft / 2, cy - half + (up ? head * 0.8 : 0), shaft, size - head * 0.8);
      tri(
        g,
        colour,
        [cx, cy + dir * half],
        [cx - wing, cy + dir * (half - head)],
        [cx + wing, cy + dir * (half - head)],
      );
      break;
    }
    case "√": {
      const h = th * 0.3;
      lines(g, colour, 1.3, [
        [cx - h * 1.4, cy],
        [cx - h * 0.9, cy - h * 0.2],
        [cx - h * 0.3, cy + h],
        [cx + h * 0.3, cy - h],
        [cx + h * 1.8, cy - h],
      ]);
      break;
    }
    case "•":
      g.fillStyle = css(colour);
      g.beginPath();
      g.arc(cx, cy, th * 0.11, 0, Math.PI * 2);
      g.fill();
      break;
    default: {
      if (k.minor) {
        // ÷・× のキー：右に小さく / と * も描く。
        const main = Math.min(tw * 0.46, th * 0.78);
        text(g, k.label, tx + tw * 0.37, cy, main, colour, 1, tw * 0.5);
        text(g, k.minor, tx + tw * 0.74, cy + main * 0.08, main * 0.8, colour, 1, tw * 0.3);
        break;
      }
      const [cap, squeeze] = labelSize(k, tw, th);
      text(g, k.label, cx, cy, cap, colour, squeeze, tw * 0.88);
    }
  }
}

/**
 * キーの名前の大文字の高さと横の詰め具合（上面の幅 tw・高さ th から）。
 * @param {{label: string, style: number}} k キー。
 * @param {number} tw 上面の幅。
 * @param {number} th 上面の高さ。
 * @returns {[number, number]} [大文字の高さ, 横の倍率]（text() の cap と squeeze）。
 */
function labelSize(k, tw, th) {
  const one = [...k.label].length === 1;
  if (k.style === Style.Letter && one) return [Math.min(tw * 0.39, th * 0.8), 1];
  if (k.style === Style.Number && one) return [Math.min(tw * 0.48, th * 0.78), 1];
  if (k.style === Style.Number) return [Math.min(tw * 0.4, th * 0.64), 0.86];
  if (k.style === Style.Pf) return [th * 0.8, 0.92];
  if (k.style === Style.Function || k.style === Style.Red) return [Math.min(tw * 0.34, th * 0.7), 0.9];
  return [Math.min(tw * 0.39, th * 0.74), 0.8];
}

/**
 * キーの上の印字（SHIFT・2ndF で入る文字、PF キーの上の名前など）。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {object} k キー（shift・extra・style・id を使う）。
 */
function drawLegends(g, k) {
  const cx = k.x + k.w / 2,
    big = 0.94;
  if (k.shift === "TITLE") {
    const y = k.y - 7.9,
      bw = k.w * 0.9;
    g.fillStyle = css(Look.marks);
    g.fillRect(cx - bw / 2, y - 4.4, bw, 8.8);
    text(g, "TITLE", cx, y, 6.4, shade(Look.body, -0.5), 0.8, bw - 1.5, false);
  } else if (k.style === Style.Function || k.style === Style.Red) {
    text(g, k.shift, cx, k.y - 7.8, 7.8 * big, Look.science, 0.86, k.w + 12, false);
  } else if (k.shift) {
    const fn = k.style === Style.Green || k.style === Style.Enter || k.id === "RCL";
    const white = ["ON/BRK", "CAPS", "KANA", "CTRL"].includes(k.id);
    const colour = white ? Look.marks : fn ? Look.function : Look.legend;
    const kana = [...k.shift].some(c => c.charCodeAt(0) > 255);
    const cap = (k.style === Style.Letter ? 7.6 : kana ? 6.6 : 7.8) * big,
      y = k.y - (k.style === Style.Letter ? 6.8 : 7.8);
    text(g, k.shift, cx, y, cap, colour, 0.8, k.w + 14, false);
  }
  if (!k.extra) return;
  if (k.style === Style.Pf) {
    const wide = [...k.extra].some(c => c.charCodeAt(0) > 255);
    text(g, k.extra, cx, k.y - 8.6, 8 * (wide ? 0.9 : 1), Look.pfLabel, 0.92, k.w + 40, true);
  } else {
    const drg = k.extra === "DRG";
    text(g, k.extra, cx, k.y - 8.6, 7.4 * big, drg ? Look.function : Look.numLegend, 0.86, k.w + 10, !drg);
  }
}

/**
 * リセットボタン（丸い穴）と、その上の「RESET」の文字を描く。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {{x: number, y: number, w: number, h: number}} k リセットボタンのキー。
 * @param {boolean} down 押している色にするか。
 */
function drawReset(g, k, down) {
  const cx = k.x + k.w / 2,
    cy = k.y + k.h / 2;
  text(g, "RESET", cx, k.y - 8.4, 7.4, Look.marks, 0.72, 24, false);
  g.beginPath();
  g.arc(cx, cy, 5.4, 0, Math.PI * 2);
  g.fillStyle = down ? css(Pressed) : "rgb(20,21,22)";
  g.fill();
  g.strokeStyle = css(shade(Look.body, -0.25));
  g.lineWidth = 1;
  g.stroke();
}

/**
 * キーの右下に、カナの記号（「 」 、 。 ・）を描く。
 * @param {CanvasRenderingContext2D} g 描く先。
 * @param {string} mark 記号（Marks の値）。
 * @param {{x: number, y: number, w: number, h: number}} k キー。
 */
function drawKanaMark(g, mark, k) {
  const right = k.x + k.w,
    bottom = k.y + k.h;
  g.strokeStyle = css(Look.marks);
  g.lineWidth = 0.8;
  if (mark === "「" || mark === "」") {
    const l = right + 0.5,
      r = right + 4,
      t = bottom - 6.5,
      b = bottom + 1;
    if (mark === "「")
      lines(g, Look.marks, 0.8, [
        [r, t],
        [l, t],
        [l, b],
      ]);
    else
      lines(g, Look.marks, 0.8, [
        [r, t],
        [r, b],
        [l, b],
      ]);
    return;
  }
  const bx = right + 3,
    by = bottom - 5;
  g.strokeRect(bx, by, 6, 6.5);
  if (mark === "、")
    lines(g, Look.marks, 0.8, [
      [bx + 1.2, by + 6.5 - 2.6],
      [bx + 2.4, by + 6.5 - 1.2],
    ]);
  else if (mark === "。") {
    g.beginPath();
    g.arc(bx + 1.9, by + 6.5 - 1.9, 1, 0, Math.PI * 2);
    g.stroke();
  } else {
    g.fillStyle = css(Look.marks);
    g.beginPath();
    g.arc(bx + 3, by + 3.25, 0.9, 0, Math.PI * 2);
    g.fill();
  }
}

// ---- 液晶（ドットは lcd.js） -------------------------------------------------------------------
// 表示シンボルの 2 つの行の中心（DotRegion の上端からのドット数、負はドットの上）と、文字の高さ（ドット数）。
const UpperRow = -7.0,
  LowerRow = -2.1,
  CapDots = 2.35;

/**
 * 表示シンボル（名前、範囲、行、どのバイトのどのビットか）。
 * 各要素は [名前, 左端, 右端（DotRegion の左端からのドット数）, 行（UpperRow か LowerRow）, バイトの番号（Core.symbols の index）,
 * ビット, joined（前の名前に続けて置くもの。位置を前の名前からの差で決める）]。
 */
export const Legends = [
  ["BUSY", 4.2, 17.4, LowerRow, 0, 1, false],
  ["DBL", 24.3, 33.9, LowerRow, 0, 8, false],
  ["RUN", 39.3, 49.2, LowerRow, 0, 2, false],
  ["PRO", 54.3, 64.5, LowerRow, 0, 4, false],
  ["DE", 114.2, 120.6, UpperRow, 5, 16, false],
  ["G", 121.2, 124.8, UpperRow, 5, 8, true],
  ["RAD", 125.7, 135.3, UpperRow, 5, 4, true],
  ["HYP", 140.7, 150.6, UpperRow, 4, 4, false],
  ["2ndF", 119.4, 131.4, LowerRow, 4, 16, false],
  ["CAPS", 136.5, 150.3, LowerRow, 4, 8, false],
  ["PRINT", 186, 201.3, UpperRow, 5, 1, false],
  ["カナ", 181.2, 188.7, LowerRow, 4, 2, false],
  ["小文字", 192.3, 205.8, LowerRow, 4, 1, false],
  ["E", 208.2, 211.8, LowerRow, 5, 2, false],
];

/**
 * 液晶のガラス（地の色）を描く。
 * @param {CanvasRenderingContext2D} g 描く先（ケースの絵の単位）。
 */
export function drawGlass(g) {
  const gl = LcdRegion;
  roundRect(g, gl.x, gl.y, gl.w, gl.h, 2);
  g.fillStyle = vgrad(g, gl.y, gl.y + gl.h, [
    [0, GlassTop],
    [1, GlassBottom],
  ]);
  g.fill();
}

/**
 * 表示シンボルを描く（sym[i] は表示シンボルのバイト）。点いているものは Ink、消えているものは Ghost で描く。
 * BATT（電池の印）はバイト 6 のビット 0。
 * @param {CanvasRenderingContext2D} g 描く先（ケースの絵の単位）。
 * @param {number[]} sym 表示シンボルの 8 バイト（Core.symbols(0〜7)）。
 */
export function drawSymbols(g, sym) {
  const d = DotRegion,
    dotW = d.w / 240,
    dotH = d.h / 32,
    cap = CapDots * dotH;
  let prevFrom = 0,
    prevAt = 0;
  for (const [name, from, to, row, byte, mask, joined] of Legends) {
    const at = joined ? prevAt + (from - prevFrom) * dotW : d.x + from * dotW,
      mid = d.y + row * dotH;
    const on = (sym[byte] & mask) !== 0;
    lettering(g, name, at, at + (to - from) * dotW, mid - cap / 2, mid + cap / 2, on ? Ink : Ghost, true);
    prevFrom = from;
    prevAt = at;
  }
  const bx = d.x + 219.7 * dotW,
    bm = d.y + LowerRow * dotH,
    batt = sym[6] & 1 ? Ink : Ghost;
  g.fillStyle = css(batt);
  g.fillRect(bx, bm - 1.6 * dotH, 15.9 * dotW, 3.2 * dotH);
  g.fillRect(bx - 1.3 * dotW, bm - 0.67 * dotH, 1.3 * dotW + 0.6, 1.34 * dotH);
  lettering(g, "BATT", bx + 2.4 * dotW, bx + 14.2 * dotW, bm - cap / 2, bm + cap / 2, Glass, true);
}
