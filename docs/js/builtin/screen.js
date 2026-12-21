// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の画面：文字（40 桁 × 4 行）、点と線、表示シンボル。
//
// 画面の文字は RAM に置かず（text）、液晶（HD61202 を 2 つ）にはその字形を描く。縦のスクロールは、
// 液晶の表示開始ラインをずらして行う。ずらした段数 k は IOCS の作業域 +08h にあり、左半分の行 r はページ r + k、
// 右半分はページ r + 4 + k になる（どちらも 8 で割った余り）。
import { Im } from "./cpu.js";

export const Columns = 40,
  Rows = 4;
export const DotColumns = 240,
  DotRows = 32,
  GlyphWidth = 6;

/** システム領域の番地。 */
export const Sys = {
  OutX: 0xbfc27, // 文字を出す位置
  OutY: 0xbfc28,
  OutFlags: 0xbfc29, // ビット 6：制御コードも文字として出す
  Pattern: 0xbfc2a, // 線の模様
  FontLow: 0xbfc87, // 00h〜1Fh の字形
  Font80: 0xbfc8a,
  FontE0: 0xbfc8d,
  Font20: 0xbfc90,
  FontA0: 0xbfc93,
  DotMode: 0xbfc96,
  Battery: 0xbfc97, // 表示シンボル（論理ページ 6、0、4、5）
  Mode: 0xbfc98,
  Shift: 0xbfc99,
  Angle: 0xbfc9a,
  CursorX: 0xbfc9b,
  CursorY: 0xbfc9c,
  WindowW: 0xbfc9d,
  Style: 0xbfca1, // ビット 6：反転
};
/** IOCS の作業域の中の、ずらした段数。 */
const StartRow = 0x08;
/** 表示シンボルを書く列（コントローラ 1 の最後の列）と、論理ページごとの元の番地（0 は何も出さない）。 */
const SymbolColumn = 63;
const SymbolSources = [Sys.Mode, 0, 0, 0, Sys.Shift, Sys.Angle, Sys.Battery, 0];

/** x 座標 → [コントローラ（0：1、1：2）, 列]。 */
const ColumnMap = Array.from({ length: DotColumns }, (_, x) => {
  if (x < 64) return [1, x];
  if (x < 120) return [0, x - 64];
  if (x < 176) return [0, 175 - x];
  return [1, 239 - x];
});

/** 点の書き方。 */
export const Dot = { Set: 0, Clear: 1, Invert: 2 };

/**
 * 線の時間（ミリ秒）：点を 1 つたどる、水平でない線ならその分、点を 1 つ描く、画面の外にある線。
 * 塗るときは、画面の中の点を 1 つたどる、点を 1 つ描く、1 行。
 */
const StepTime = 0.2,
  SlantTime = 0.04,
  DrawTime = 0.5,
  OutsideTime = 1,
  FillStepTime = 0.18,
  FillDrawTime = 0.54,
  RowTime = 0.7;
/** 1 回の線や塗りで待つ時間の上限（ミリ秒）。画面全体を塗る時間より少し長い。 */
export const MostDrawTime = 6000;

/** 16 ビットの模様を、上へ n ビット回す。 */
const turn = (pattern, n) => ((pattern << (n & 15)) | (pattern >> (16 - (n & 15)))) & 0xffff;

/** 画面。 */
export class TextScreen {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
    /** 画面の文字（40 桁 × 4 行）。 */
    this.text = new Uint8Array(Columns * Rows).fill(0x20);
  }
  /** ずらした段数。 */
  get shift() {
    return this.m.r8(this.m.i24(Im.IocsWork) + StartRow) & 7;
  }
  set shift(k) {
    this.m.w8(this.m.i24(Im.IocsWork) + StartRow, k & 7);
    this.sendStart();
  }
  /** 表示開始ラインを液晶へ送る。 */
  sendStart() {
    this.m.mod._e500_lcd_command(this.m.handle, 0xc0 | (this.shift << 3));
  }

  // ---- 液晶の 1 バイト（縦 8 ドット） ----------------------------------------------------------
  /**
   * x 座標と行から、コントローラ、ページ、列を求める。
   * @param {number} x 0〜239。
   * @param {number} row 0〜3。
   * @returns {[number, number, number]}
   */
  cell(x, row) {
    const [controller, column] = ColumnMap[x];
    return [controller, (row + this.shift + (x < 120 ? 0 : 4)) & 7, column];
  }
  /** 1 バイト読む。 @param {number} x @param {number} row @returns {number} */
  getByte(x, row) {
    const [controller, page, column] = this.cell(x, row),
      { m } = this;
    return m.heap[(controller ? m.lcd2At : m.lcd1At) + page * 64 + column];
  }
  /** 1 バイト書く。 @param {number} x @param {number} row @param {number} value */
  setByte(x, row, value) {
    const [controller, page, column] = this.cell(x, row);
    this.raw(controller, page, column, value);
  }
  /** 表示 RAM に書く。 */
  raw(controller, page, column, value) {
    const { m } = this;
    if (m.heap[(controller ? m.lcd2At : m.lcd1At) + page * 64 + column] === (value & 0xff)) return;
    m.mod._e500_lcd_put(m.handle, controller, page, column, value & 0xff);
  }

  // ---- 文字 ------------------------------------------------------------------------------------
  /** 字形の番地。 @param {number} code 文字。 @returns {number} */
  glyphAt(code) {
    const { m } = this;
    if (code < 0x20) return m.r24(Sys.FontLow) + code * GlyphWidth;
    if (code < 0x80) return m.r24(Sys.Font20) + (code - 0x20) * GlyphWidth;
    if (code < 0xa0) return m.r24(Sys.Font80) + (code - 0x80) * GlyphWidth;
    if (code < 0xe0) return m.r24(Sys.FontA0) + (code - 0xa0) * GlyphWidth;
    return m.r24(Sys.FontE0) + (code - 0xe0) * GlyphWidth;
  }
  /** 字形（6 バイト）を描く。 @param {number} col @param {number} row @param {ArrayLike<number>} glyph */
  drawGlyph(col, row, glyph) {
    const flip = this.m.r8(Sys.Style) & 0x40 ? 0xff : 0;
    for (let i = 0; i < GlyphWidth; i++) this.setByte(col * GlyphWidth + i, row, glyph[i] ^ flip);
  }
  /** 文字の字形だけを描く（画面の文字は変えない）。 */
  draw(col, row, code) {
    this.drawGlyph(col, row, this.m.read(this.glyphAt(code), GlyphWidth));
  }
  /** 文字を置く。 @param {number} col 0〜39 @param {number} row 0〜3 @param {number} code */
  put(col, row, code) {
    this.text[row * Columns + col] = code;
    this.draw(col, row, code);
  }
  /** 画面の文字。 @param {number} at 位置（行 × 40 + 桁）。 @returns {number} */
  at(at) {
    return this.text[at];
  }
  /** その位置のマスを、画面の文字で描き直す。 @param {number} at */
  redraw(at) {
    if (at >= 0 && at < Columns * Rows) this.draw(at % Columns, Math.floor(at / Columns), this.at(at));
  }
  /** 行の点を消す（表示シンボルの列は残す）。 @param {number} row */
  clearDots(row) {
    for (let x = 0; x < DotColumns; x++) this.setByte(x, row, 0);
    // 中央のコントローラの、画面に出ない列（表示シンボルのほか）は触らない
  }
  /** 行を空白にする。 @param {number} row */
  clearRow(row) {
    row &= 3;
    this.text.fill(0x20, row * Columns, (row + 1) * Columns);
    this.clearDots(row);
  }
  /** 画面を消す（位置は変えない）。 */
  erase() {
    for (let row = 0; row < Rows; row++) this.clearRow(row);
  }
  /** 画面を消し、位置を左上にする。 */
  clear() {
    this.erase();
    this.move(0, 0);
  }
  /** 1 行上へ送る。 */
  scrollUp() {
    this.shift = this.shift + 1;
    this.clearDots(Rows - 1);
    this.symbols();
    this.text.copyWithin(0, Columns);
    this.text.fill(0x20, Columns * (Rows - 1));
  }
  /** 1 行下へ送る。 */
  scrollDown() {
    this.shift = this.shift - 1;
    this.clearDots(0);
    this.symbols();
    this.text.copyWithin(Columns, 0);
    this.text.fill(0x20, 0, Columns);
  }
  /** 表示シンボルを描く。 */
  symbols() {
    SymbolSources.forEach((from, page) =>
      this.raw(0, (page + this.shift) & 7, SymbolColumn, from ? this.m.r8(from) : 0),
    );
  }
  /** 表示シンボルのバイトを変える。 @param {number} where Sys の番地。 @param {number} clear @param {number} set */
  symbol(where, clear, set) {
    this.m.w8(where, (this.m.r8(where) & ~clear) | set);
    this.symbols();
  }

  // ---- 文字の出力（出す位置は BFC27h、BFC28h） -------------------------------------------------
  get x() {
    return this.m.r8(Sys.OutX);
  }
  set x(v) {
    this.m.w8(Sys.OutX, v);
    this.m.w8(Sys.CursorX, v);
  }
  get y() {
    return this.m.r8(Sys.OutY);
  }
  set y(v) {
    this.m.w8(Sys.OutY, v);
    this.m.w8(Sys.CursorY, v);
  }
  /** 出す位置を変える。 @param {number} x @param {number} y */
  move(x, y) {
    this.x = x;
    this.y = y;
  }
  /** 一番下の行の下で待っていれば、画面を送る。 */
  settle() {
    if (this.y < Rows) return;
    this.scrollUp();
    this.y = Rows - 1;
  }
  /** 次の行の行頭へ。一番下の行からは、次の文字を出すまで画面を送らずに待つ。 */
  newline() {
    this.x = 0;
    if (this.y < Rows) this.y = this.y + 1;
    else {
      this.scrollUp();
      this.y = Rows;
    }
  }
  /** 40 桁目の右で待っていれば、次の行へ。 */
  wrap() {
    if (this.x >= Columns) this.newline();
  }
  /** 1 文字を出す（制御コードも働く）。 @param {number} code */
  write(code) {
    if (code >= 0x20 || this.m.r8(Sys.OutFlags) & 0x40) {
      this.wrap();
      this.settle();
      this.put(this.x, this.y, code);
      this.x = this.x + 1;
      return;
    }
    switch (code) {
      case 0x0d:
        this.x = 0;
        break;
      case 0x0a:
        this.newline();
        break;
      case 0x0c:
        this.clear();
        break;
      case 0x0b:
        this.move(0, 0);
        break;
      case 0x1e:
        this.settle();
        if (this.y > 0) this.y = this.y - 1;
        break;
      case 0x1f: {
        const { x } = this;
        this.newline();
        this.x = x;
        break;
      }
      case 0x08:
      case 0x1d:
        this.wrap();
        if (this.x > 0) this.x = this.x - 1;
        break;
      case 0x1c:
        this.wrap();
        this.x = this.x + 1;
        break;
      case 0x09:
        this.wrap();
        this.x = (this.x | 7) + 1;
        break;
    }
    this.move(this.x, this.y);
  }
  /** 文字列を、制御コードも文字として出す。 @param {string} text */
  print(text) {
    for (let i = 0; i < text.length; i++) {
      this.wrap();
      this.settle();
      this.put(this.x, this.y, text.charCodeAt(i));
      this.x = this.x + 1;
    }
  }

  // ---- 点と線 ----------------------------------------------------------------------------------
  /** 点が点いているか。画面の外は -1。 @param {number} x @param {number} y @returns {number} */
  point(x, y) {
    if (x < 0 || x >= DotColumns || y < 0 || y >= DotRows) return -1;
    return (this.getByte(x, y >> 3) >> (y & 7)) & 1;
  }
  /** 点を描く。 @param {number} x @param {number} y @param {number} mode Dot の値。 @returns {boolean} 画面の中か。 */
  plot(x, y, mode) {
    if (x < 0 || x >= DotColumns || y < 0 || y >= DotRows) return false;
    const bit = 1 << (y & 7),
      old = this.getByte(x, y >> 3);
    this.setByte(x, y >> 3, mode === Dot.Set ? old | bit : mode === Dot.Clear ? old & ~bit : old ^ bit);
    return true;
  }
  /**
   * 縦 8 ドットを書く（bits のビット 0 が y）。
   * @param {number} x @param {number} y @param {number} bits
   * @param {number} mode 0：置き換え、1：点けるだけ、2：反転。
   */
  column(x, y, bits, mode) {
    if (x < 0 || x >= DotColumns) return;
    for (let row = Math.max(0, y >> 3); row <= Math.min(3, (y + 7) >> 3); row++) {
      const move = y - row * 8,
        part = (move >= 0 ? bits << move : bits >> -move) & 0xff,
        mask = (move >= 0 ? 0xff << move : 0xff >> -move) & 0xff,
        old = this.getByte(x, row);
      this.setByte(x, row, mode === 0 ? (old & ~mask) | part : mode === 1 ? old | part : old ^ part);
    }
  }
  /** 縦 8 ドットを読む（画面の下を越えた所は 0）。 */
  readColumn(x, y) {
    let bits = 0;
    for (let i = 0; i < 8; i++) if (this.point(x, y + i) === 1) bits |= 1 << i;
    return bits;
  }
  /**
   * 線を引く。模様の 1 のところだけ描く。
   * @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1
   * @param {number} mode Dot の値。
   * @param {number} pattern 16 ビットの模様（上のビットから使う）。画面の外でも進む。
   * @param {number} [skip] 1 なら、始点を描かない（模様も進めない）。
   * @returns {{pattern: number, drawn: number, time: number}} 回したあとの模様、描いた点の数、時間（ミリ秒）。
   */
  line(x0, y0, x1, y1, mode, pattern, skip = 0) {
    const dx = Math.abs(x1 - x0),
      dy = Math.abs(y1 - y0),
      sx = Math.sign(x1 - x0),
      sy = Math.sign(y1 - y0),
      steps = Math.max(dx, dy);
    const outside = (a, b, size) => Math.max(a, b) < 0 || Math.min(a, b) >= size;
    if (outside(x0, x1, DotColumns) || outside(y0, y1, DotRows))
      return { pattern: turn(pattern, steps + 1 - skip), drawn: 0, time: OutsideTime };
    let drawn = 0,
      x = x0,
      y = y0,
      // ちょうど半分の所は、始点の側の点を選ぶ
      error = steps >> 1;
    for (let i = 0; i <= steps; i++) {
      if (i >= skip) {
        if (pattern & 0x8000 && this.plot(x, y, mode)) drawn++;
        pattern = turn(pattern, 1);
      }
      if (dx >= dy) {
        x += sx;
        error -= dy;
        if (error < 0) {
          y += sy;
          error += dx;
        }
      } else {
        y += sy;
        error -= dx;
        if (error < 0) {
          x += sx;
          error += dy;
        }
      }
    }
    return { pattern, drawn, time: (steps + 1 - skip) * (dy ? StepTime + SlantTime : StepTime) + drawn * DrawTime };
  }
  /** 四角を塗る。模様は、行をまたいで続く。引数と戻り値は line() と同じ形。 */
  fill(x0, y0, x1, y1, mode, pattern) {
    const step = y1 < y0 ? -1 : 1,
      width = Math.max(0, Math.min(DotColumns - 1, Math.max(x0, x1)) - Math.max(0, Math.min(x0, x1)) + 1);
    let drawn = 0,
      time = 0;
    for (let y = y0; y !== y1 + step; y += step) {
      const row = this.line(x0, y, x1, y, mode, pattern);
      ({ pattern } = row);
      drawn += row.drawn;
      time += RowTime + (y >= 0 && y < DotRows ? width * FillStepTime : 0) + row.drawn * FillDrawTime;
    }
    return { pattern, drawn, time };
  }
}
