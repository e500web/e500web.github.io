// SPDX-License-Identifier: GPL-2.0-or-later
// 液晶の絵：ガラスと表示シンボルの上に、240×32 のドットを重ねる。
//
// 液晶は毎フレームのように変わるので、ここが描画でいちばん重い。7680 個のドットを図形として塗ると遅いため、
// ドットの層は画素の並び（ImageData）に直接書き、変わった行だけを書き直す。ガラスと表示シンボルは別の canvas に
// 描いておき、表示シンボルが変わったときだけ描き直す。
import { drawGlass, drawSymbols } from "./casedraw.js";
import { DotRegion, LcdRegion, Ink } from "./layout.js";
import { Width, Height } from "./core.js";

/** ドットの濃さの段（0〜MaxLevel）。 */
export const MaxLevel = 32;
/** 1 つのドットのます目のうち、色の付く部分の割合（残りは、となりのドットとのすき間）。 */
const InkWidth = 0.9,
  InkHeight = 0.92;
/** 濃さの段ごとの不透明度（0〜255）。消えたドットもうっすら見える（実機のガラスと同じ）。 */
const Opacity = Float32Array.from({ length: MaxLevel + 1 }, (_, level) => 255 * (0.07 + (0.93 * level) / MaxLevel));

/** ドットの色の 1 画素（ImageData は赤・緑・青・不透明度の順なので、数としては赤が下の桁）。不透明度は 0。 */
const InkWord = Ink.r | (Ink.g << 8) | (Ink.b << 16);

/**
 * 等間隔に並ぶドットの 1 つ 1 つが、どの画素をどれだけ覆うか（横と縦のどちらにも使う）。
 * 画素の境目をまたぐドットは、またいだ画素のそれぞれを、重なった長さの分だけ塗る（縁がなめらかに見える）。
 * @param {number} count ドットの数。
 * @param {number} start 最初のドットの始まり（画素の単位）。
 * @param {number} pitch ドットの間隔（画素の単位）。
 * @param {number} ink 色の付く部分の長さ（画素の単位）。
 * @returns {{first: number, cover: number[]}[]} ドットごとの、最初の画素 first と、そこから続く画素の覆われる割合。
 */
function dotSpans(count, start, pitch, ink) {
  return Array.from({ length: count }, (_, dot) => {
    const from = start + dot * pitch,
      to = from + ink,
      first = Math.floor(from),
      cover = [];
    for (let pixel = first; pixel < to; pixel++) cover.push(Math.min(to, pixel + 1) - Math.max(from, pixel));
    return { first, cover };
  });
}

/**
 * 決まった大きさの液晶の絵。update() で中身を渡し、drawOn() でほかの canvas に重ねる。
 */
export class Lcd {
  /**
   * @param {number} scale ケースの絵（layout.js の座標）の 1 単位を何ピクセルで描くか。
   */
  constructor(scale) {
    this.scale = scale;
    this.symbols = null; // glass に描いてある表示シンボル（まだ描いていなければ null）
    this.glass = document.createElement("canvas");
    this.glass.width = Math.ceil(LcdRegion.w * scale);
    this.glass.height = Math.ceil(LcdRegion.h * scale);

    // ドットの層は、液晶の左上からドットの並びの左上までの、端数のない画素から始める。
    const left = (DotRegion.x - LcdRegion.x) * scale,
      top = (DotRegion.y - LcdRegion.y) * scale,
      dotW = (DotRegion.w / Width) * scale,
      dotH = (DotRegion.h / Height) * scale;
    this.dotsX = Math.floor(left);
    this.dotsY = Math.floor(top);
    this.columns = dotSpans(Width, left - this.dotsX, dotW, dotW * InkWidth);
    this.rows = dotSpans(Height, top - this.dotsY, dotH, dotH * InkHeight);
    this.dots = document.createElement("canvas");
    this.dots.width = Math.ceil(left - this.dotsX + DotRegion.w * scale) + 1;
    this.dots.height = Math.ceil(top - this.dotsY + DotRegion.h * scale) + 1;

    this.levels = new Uint8Array(Width * Height).fill(255); // 描いてある濃さ（255：まだ描いていない）
    this.pixels = new ImageData(this.dots.width, this.dots.height);
    this.words = new Uint32Array(this.pixels.data.buffer); // 同じ中身を、1 画素 1 つの数として書く
    /** ドットの行ごとに、横に引き伸ばした 1 本の線（画素ごとの不透明度）。縦にはこれを並べるだけで済む。 */
    this.lines = Array.from({ length: Height }, () => new Float32Array(this.dots.width));
  }
  /**
   * 絵を、渡した中身に合わせる（変わったところだけ描き直す）。
   * @param {Uint8Array} levels ドットごとの濃さの段（Width×Height、0〜MaxLevel）。
   * @param {number[]} symbols 表示シンボルの 8 バイト（Core.symbols(0〜7)）。
   */
  update(levels, symbols) {
    if (symbols.some((byte, i) => byte !== this.symbols?.[i])) this.drawBack(symbols);
    let first = Infinity,
      last = -1;
    for (let row = 0; row < Height; row++)
      if (this.updateLine(row, levels)) {
        first = Math.min(first, row);
        last = row;
      }
    if (last >= 0) this.drawDots(first, last);
  }
  /**
   * ガラスと表示シンボルを描き直す。
   * @param {number[]} symbols 表示シンボルの 8 バイト。
   */
  drawBack(symbols) {
    const g = this.glass.getContext("2d"),
      s = this.scale;
    g.setTransform(s, 0, 0, s, -LcdRegion.x * s, -LcdRegion.y * s);
    g.clearRect(LcdRegion.x, LcdRegion.y, LcdRegion.w, LcdRegion.h);
    drawGlass(g);
    drawSymbols(g, symbols);
    this.symbols = [...symbols];
  }
  /**
   * ドットの 1 行の濃さが変わっていれば、その行の線を作り直す。
   * @param {number} row ドットの行（0〜31）。
   * @param {Uint8Array} levels すべてのドットの濃さの段。
   * @returns {boolean} 変わっていたら true。
   */
  updateLine(row, levels) {
    const at = row * Width;
    let x = 0;
    while (x < Width && levels[at + x] === this.levels[at + x]) x++;
    if (x === Width) return false;
    const line = this.lines[row].fill(0);
    for (x = 0; x < Width; x++) {
      const level = levels[at + x],
        { first, cover } = this.columns[x];
      this.levels[at + x] = level;
      for (let i = 0; i < cover.length; i++) line[first + i] += Opacity[level] * cover[i];
    }
    return true;
  }
  /**
   * ドットの行 first〜last が覆う画素を書き直す。
   * @param {number} first 最初の行。
   * @param {number} last 最後の行。
   */
  drawDots(first, last) {
    const { rows, pixels, words } = this,
      { width } = pixels,
      top = rows[first].first,
      bottom = rows[last].first + rows[last].cover.length; // この 1 つ前の画素まで
    const sum = new Float32Array(width);
    let insideOf = -1; // 前の画素の行が、すっかり中に入っていたドットの行（なければ -1）
    for (let y = top; y < bottom; y++) {
      const at = y * width;
      if (insideOf >= 0 && rows[insideOf].cover[y - rows[insideOf].first] === 1) {
        words.copyWithin(at, at - width, at); // 同じドットの行の続きなので、前の画素の行と同じ
        continue;
      }
      // この画素の行にかかるドットの行を足す（縁や、倍率が小さいときは、前後の行が 1 つの画素に重なる）。
      insideOf = -1;
      sum.fill(0);
      for (let row = 0; row < Height && rows[row].first <= y; row++) {
        const cover = rows[row].cover[y - rows[row].first];
        if (!cover) continue;
        if (cover === 1) insideOf = row;
        const line = this.lines[row];
        for (let x = 0; x < width; x++) sum[x] += line[x] * cover;
      }
      for (let x = 0; x < width; x++) words[at + x] = InkWord | (sum[x] << 24);
    }
    this.dots.getContext("2d").putImageData(pixels, 0, 0, 0, top, width, bottom - top);
  }
  /**
   * 液晶の絵を、ほかの canvas の LcdRegion の位置に重ねる。
   * @param {CanvasRenderingContext2D} g 描く先（ケースの絵の単位になっていること）。
   */
  drawOn(g) {
    const { scale, glass, dots } = this;
    g.drawImage(glass, LcdRegion.x, LcdRegion.y, glass.width / scale, glass.height / scale);
    g.drawImage(
      dots,
      LcdRegion.x + this.dotsX / scale,
      LcdRegion.y + this.dotsY / scale,
      dots.width / scale,
      dots.height / scale,
    );
  }
}
