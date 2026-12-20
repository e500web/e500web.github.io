// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の LIST の一覧（PRO モード）：行を画面に並べ、「:」を点滅させた行を ↑ ↓ で移し、← → でその場で直す。
import { Columns, Rows } from "./screen.js";

const [Right, Left, Up, Down, Enter, Brk] = [0x1c, 0x1d, 0x1e, 0x1f, 0x0d, 3];
const BlankColon = 0x20;

/** LIST の一覧。 */
export class ListView {
  /** @param {import("./basic.js").Basic} basic */
  constructor(basic) {
    this.basic = basic;
    this.m = basic.m;
    /** 印を付けた行：{row: 段, number: 行番号}。null は印なし。 */
    this.marked = null;
  }
  /** 行を、2 段目から字下げした文字にする（空白も入った、画面のとおりの並び）。 @param {number} at 行の番地。 */
  text(at) {
    const { program } = this.basic,
      indent = " ".repeat(String(program.number(at)).length + 1);
    let rest = program.text(at),
      out = rest.slice(0, Columns);
    rest = rest.slice(Columns);
    while (rest) {
      out += indent + rest.slice(0, Columns - indent.length);
      rest = rest.slice(Columns - indent.length);
    }
    return out;
  }
  /** 行が使う段数（ちょうど埋めた行の後ろは 1 段空く）。 */
  rows(at) {
    return Math.floor(this.text(at).length / Columns) + 1;
  }
  /** 行を、段 row から出す（画面の外の段は出さない）。 */
  draw(row, at) {
    const { screen } = this.m,
      text = this.text(at),
      rows = this.rows(at);
    for (let r = 0; r < rows; r++) {
      if (row + r < 0 || row + r >= Rows) continue;
      screen.clearRow(row + r);
      const part = text.slice(r * Columns, (r + 1) * Columns);
      for (let i = 0; i < part.length; i++) screen.put(i, row + r, part.charCodeAt(i));
    }
    return rows;
  }
  /** 段 row から、画面に入るだけ行を出し、残りを消す。出力の位置は、出した行の後ろ。 */
  fill(row, at) {
    const { program } = this.basic,
      { screen } = this.m;
    for (; row < Rows && !program.atEnd(at); at = program.next(at)) row += this.draw(row, at);
    for (let r = row; r < Rows; r++) screen.clearRow(r);
    screen.move(0, Math.min(row, Rows));
  }
  /** 段 row より上を、行 at の前の行で下から埋める。 */
  above(row, at) {
    const { program } = this.basic;
    for (let r = 0; r < row; r++) this.m.screen.clearRow(r);
    for (let line = program.previous(at); line !== null && row > 0; line = program.previous(line)) {
      row -= this.rows(line);
      this.draw(row, line);
    }
  }
  /** 印を付ける。 */
  mark(row, at) {
    this.marked = { row, number: this.basic.program.number(at) };
  }
  /** 行 at を段 row に出し、上を前の行、下を続きの行で埋めて、印を付ける。 */
  showAt(row, at) {
    this.mark(row, at);
    this.above(row, at);
    this.fill(row, at);
  }
  /** 画面を消し、行 at から出す。 */
  showDown(at) {
    this.m.screen.clear();
    this.mark(0, at);
    this.fill(0, at);
  }
  /** 画面を消し、行 at を下の端に、前の行をその上に出す。 */
  showUp(at) {
    this.m.screen.clear();
    const row = Math.max(0, Rows - this.rows(at));
    this.showAt(row, at);
    this.m.screen.move(0, Rows);
  }
  /** 印の行の番地（なくなっていれば null）。 */
  get current() {
    const { program } = this.basic,
      at = program.find(this.marked.number);
    return program.atEnd(at) || program.number(at) !== this.marked.number ? null : at;
  }
  /** 印を次の行へ移す（画面に入るまで送る）。 @returns {boolean} 印の行があるか。 */
  down() {
    const { program } = this.basic,
      { screen } = this.m,
      at = this.current;
    if (at === null) return false;
    let row = this.marked.row + this.rows(at);
    const next = program.next(at);
    if (program.atEnd(next)) return true;
    for (let more = row + this.rows(next) - Rows; more > 0; more--) {
      screen.scrollUp();
      if (row > 0) row--;
      if (screen.y > 0 && screen.y < Rows) screen.y = screen.y - 1;
    }
    this.place(row, next);
    return true;
  }
  /** 印を前の行へ移す。 @returns {boolean} 印の行があるか。 */
  up() {
    const { screen } = this.m,
      at = this.current;
    if (at === null) return false;
    const line = this.basic.program.previous(at);
    if (line === null) return true;
    let row = this.marked.row - this.rows(line);
    for (; row < 0; row++) {
      screen.scrollDown();
      if (screen.y < Rows) screen.y = screen.y + 1;
    }
    this.place(row, line);
    return true;
  }
  /** 行を出して印を付ける。出力の位置が、出した行の中なら後ろへ。 */
  place(row, at) {
    const { screen } = this.m;
    this.mark(row, at);
    const end = Math.min(Rows, row + this.draw(row, at));
    if (screen.y < end) screen.move(0, end);
  }

  /**
   * 印を付けてキーを待つ。
   * @returns {Generator<unknown, object | null>} 入力の結果（Editor.read() と同じ）。ふつうのプロンプトに戻るなら null。
   */
  *loop() {
    const { basic } = this,
      { editor } = basic;
    for (;;) {
      const at = this.current;
      if (at === null) break;
      editor.kind = "prompt";
      editor.pos = this.marked.row * Columns + String(this.marked.number).length;
      editor.colon = true;
      let key;
      try {
        key = yield* editor.key();
      } finally {
        editor.colon = false;
        editor.pos = Columns * Rows;
      }
      // SHIFT と一緒の矢印は、2 バイトのコード 3Ch〜3Fh
      const arrow = key.a || (key.b >= 0x3c && key.b <= 0x3f ? key.b - 0x20 : 0);
      if (arrow === Down) this.down();
      else if (arrow === Up) this.up();
      else if (arrow === Right || arrow === Left) {
        const result = yield* this.edit(at, arrow, !key.a);
        if (result) return result;
      } else {
        this.marked = null;
        if (key.a === Enter) {
          this.m.screen.settle();
          return null;
        }
        return yield* editor.read("prompt", "open", key);
      }
    }
    this.marked = null;
    return null;
  }
  /** 印の行を、その場で直す。 @returns {Generator<unknown, object | null>} 印に戻るなら null。 */
  *edit(at, arrow, far) {
    const { editor } = this.basic,
      { row, number } = this.marked,
      start = row * Columns,
      end = start + this.text(at).length,
      digits = String(number).length;
    if (end > Columns * Rows) return null;
    editor.plain();
    Object.assign(editor, { start, indent: digits + 1 });
    editor.end = editor.fix(end);
    editor.grow();
    editor.cell(start + digits, BlankColon);
    editor.pos = far ? (arrow === Left ? start : editor.end) : start + digits + (arrow === Right ? 1 : -1);
    const result = yield* editor.read("prompt", "edit"),
      last = Math.floor((editor.end - 1) / Columns);
    editor.indent = 0;
    if (result.text !== undefined || ![Up, Down, Brk].includes(result.a)) {
      this.marked = null;
      return result;
    }
    // 直した所を捨てて、元のとおりに描き直す
    const { screen } = this.m,
      { x, y } = screen,
      line = this.current;
    if (line !== null) {
      const top = Math.floor(editor.start / Columns),
        below = top + this.draw(top, line);
      this.marked.row = top;
      for (let r = below; r <= last && r < Rows; r++) screen.clearRow(r);
      screen.move(x, y);
      if (result.a === Down) this.down();
      else if (result.a === Up) this.up();
    }
    return null;
  }
}
