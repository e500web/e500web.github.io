// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の行の入力：BASIC のプロンプト、INPUT、LIST の行をその場で直すところ。
//
// 打った文字は画面の文字（40 × 4）にそのまま入り、行は start から end の前までになる。プロンプトでは、上へ
// 送られて見えなくなった分を pre に持つ。初めのキーが来るまでは、印（「>」「?」や文字列）だけを出して待つ。
import { Mode, Tick } from "./cpu.js";
import { codesOf, textOf } from "./bytes.js";
import { BasicError } from "./errors.js";
import { functionKey, Code, Lamp } from "./keys.js";
import { Columns, Rows, Sys } from "./screen.js";
import { tokenize, listing } from "./tokenizer.js";
import { parse } from "./num.js";

const Cells = Columns * Rows;
/** 1 行の文字数の上限。 */
const MostLine = 254;
/** 画面の上へ送れる文字数（これより長くは打てない）。 */
const MostAbove = 81;

/** カーソルの字形。 */
const Glyph = {
  End: [0x40, 0x40, 0x40, 0x40, 0x40, 0],
  Kana: [0x60, 0x60, 0x60, 0x60, 0x60, 0],
  Over: [0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0],
  Insert: [0x08, 0x1c, 0x3e, 0x7f, 0, 0],
};

/** 関数のキーを、値の後で押したときの働き。Word：語だけ。Run：「語 値」を実行。Next：値の後ろに語。Deci：どちらも。 */
const Use = { Word: 0, Run: 1, Next: 2, Deci: 3 };
/** 2 バイトのコードの番号 → [語, 働き]。 */
const FunctionWords = new Map(
  Object.entries({
    ...{ 0x81: "SIN", 0x82: "COS", 0x83: "TAN", 0x85: "HEX", 0x86: "DEG", 0x87: "LN", 0x88: "LOG", 0x89: "RCP" },
    ...{ 0x8d: "SQR", 0x8e: "SQU", 0xa1: "ASN", 0xa2: "ACS", 0xa3: "ATN", 0xa6: "DMS", 0xa7: "EXP", 0xa8: "TEN" },
    ...{ 0xad: "CUR", 0xb3: "FACT", 0x94: "HSN", 0x95: "HCS", 0x96: "HTN", 0xb4: "AHS", 0xb5: "AHC", 0xb6: "AHT" },
  })
    .map(([code, word]) => [Number(code), [word, Use.Run]])
    .concat([
      [0x8b, ["E", Use.Word]],
      [0x8c, ["^", Use.Next]],
      [0x8f, ["", Use.Next]],
      [0xa5, ["DECI", Use.Deci]],
      [0xa9, ["POL", Use.Word]],
      [0xab, ["PI", Use.Word]],
      [0xac, ["ROT", Use.Next]],
      [0xb2, ["REC", Use.Word]],
    ]),
);

/** 値の後に打つと、値を先に入れる記号。 */
const Operators = [..."+-*/=<>"].map(c => c.charCodeAt(0));
/** 制御コードと 2 バイトのコードのうち、初めに押すと入力が始まるもの（ほかは何もしない）。 */
const Starting = new Set([3, 5, 8, 10, 11, 12, 13, 0x12, 0x18, 0x1c, 0x1d, 0x1e, 0x1f]);
const StartingPairs = new Set([4, 5, 6, 7, 9, 0x25, 0x2c, 0x3c, 0x3d, 0x3e, 0x3f, 0x5e, 0x5f, 0x90, 0xb0]);
/** カーソルと Enter、BRK のコード（listview.js も使う）。 */
export const [Right, Left, Up, Down, Enter, Brk] = [0x1c, 0x1d, 0x1e, 0x1f, 0x0d, 3];

/** 行の入力。 */
export class Editor {
  /** @param {import("./basic.js").Basic} basic */
  constructor(basic) {
    this.basic = basic;
    this.m = basic.m;
    /** 入力の範囲とカーソル（画面の位置。pos が画面の外ならカーソルを出さない）。 */
    this.start = this.end = 0;
    this.pos = Cells;
    /** 画面の上へ送った、行の初めの部分。 */
    this.pre = "";
    /** 挿入か。 */
    this.insert = false;
    /** LIST の行を直しているときの、2 段目からの字下げ（0 はふつうの入力）。 */
    this.indent = 0;
    /** "prompt"：プロンプト、"input"：INPUT。 */
    this.kind = "prompt";
    /** "mark"：印を出して初めのキーを待つ、"edit"：入力中、""：入力していない。 */
    this.phase = "";
    /** INPUT で、C・CE を押したら「?」に戻すか。 */
    this.question = false;
    /** 一番上の行に重ねて出した知らせがあるか。 */
    this.overlay = false;
    /** LIST の印を点滅させるか。 */
    this.colon = false;
  }
  /** 保存する状態。 */
  state() {
    const { start, end, pos, pre, insert, indent, kind, phase, question, overlay } = this;
    return { start, end, pos, pre, insert, indent, kind, phase, question, overlay };
  }

  // ---- 画面の位置 ------------------------------------------------------------------------------
  /** 位置 i に文字を置く。 */
  cell(i, code) {
    this.m.screen.put(i % Columns, Math.floor(i / Columns), code);
  }
  /** 出力の位置（一番下の行の下で待っていれば 160）。 */
  get here() {
    const { screen } = this.m;
    return screen.y * Columns + screen.x;
  }
  /** 出力の位置を i にする（160 なら一番下の行の右端）。 */
  moveTo(i) {
    const row = Math.min(Math.floor(i / Columns), Rows - 1);
    this.m.screen.move(i - row * Columns, row);
  }
  /** 段の中の桁（1 段目なら -1）。 */
  column(i) {
    return i - this.start < Columns ? -1 : i % Columns;
  }
  /** 次の位置（字下げは飛ばす）。 */
  next(i) {
    i++;
    return this.indent && this.column(i) === 0 ? i + this.indent : i;
  }
  /** 前の位置（字下げは飛ばす）。 */
  previous(i) {
    return this.indent && this.column(i) === this.indent ? i - this.indent - 1 : i - 1;
  }
  /** 字下げの中なら、その後ろの位置。 */
  fix(i) {
    const column = this.column(i);
    return column >= 0 && column < this.indent ? i - column + this.indent : i;
  }
  /** from から end の前までの位置。 */
  cells(from = this.start) {
    const list = [];
    for (let i = from; i < this.end; i = this.next(i)) list.push(i);
    return list;
  }
  /** 打ってある文字。 */
  get text() {
    return this.pre + textOf(this.cells().map(i => this.m.screen.at(i)));
  }

  // ---- 文字を入れる、消す ----------------------------------------------------------------------
  /** 普通の入力（上書き）にする。 */
  plain() {
    this.insert = false;
    this.indent = 0;
    this.pre = "";
    this.phase = "edit";
  }
  /** 今の出力の位置から、空の入力を始める。 */
  open() {
    this.plain();
    this.m.screen.settle();
    this.start = this.end = this.pos = this.here;
  }
  /** 印を消して、そこから入力を始める。 */
  begin() {
    if (this.start >= Cells) {
      this.open();
      return;
    }
    this.erase();
    this.plain();
  }
  /** 打った文字をすべて消す。 */
  erase() {
    this.pos = this.start;
    this.cut();
  }
  /** カーソルから後ろを消す。 */
  cut() {
    for (const i of this.cells(this.pos)) this.cell(i, 0x20);
    this.end = this.pos;
  }
  /** 1 文字入れる所があるか（なければ画面を送る）。 */
  room() {
    if (!this.insert && this.pos < this.end) return true;
    if (this.end - this.start + this.pre.length >= MostLine) return false;
    return this.end < Cells || this.scroll();
  }
  /** 画面を 1 段送って、入力の下に場所を作る。 @returns {boolean} 送れたか。 */
  scroll() {
    const { screen } = this.m;
    this.pos = Math.min(this.pos, Cells);
    this.end = Math.min(this.end, Cells);
    if (this.start < Columns) {
      if (this.start || this.indent || this.kind !== "prompt" || this.pos < Columns || this.pre.length >= MostAbove)
        return false;
      for (let i = 0; i < Columns; i++) this.pre += String.fromCharCode(screen.at(i));
      this.start = Columns;
    }
    screen.scrollUp();
    this.start -= Columns;
    this.pos = this.fix(this.pos - Columns);
    this.end = this.fix(this.end - Columns);
    if (this.indent && screen.y > 0 && screen.y < Rows) screen.y = screen.y - 1;
    return true;
  }
  /** カーソルの所に 1 文字入れる。 */
  put(code) {
    if (!this.room()) return;
    if (this.insert && this.pos < this.end) {
      const cells = this.cells(this.pos),
        old = cells.map(i => this.m.screen.at(i));
      [...cells.slice(1), this.end].forEach((i, n) => this.cell(i, old[n]));
      this.end = this.next(this.end);
      this.grow();
    }
    this.cell(this.pos, code);
    this.pos = this.next(this.pos);
    if (this.pos > this.end) {
      this.end = this.pos;
      this.grow();
    }
    if (this.pos >= Cells) this.scroll();
  }
  /** 文字列を入れる。 */
  putText(text) {
    for (const code of codesOf(text)) this.put(code);
  }
  /** カーソルの所の文字を消して詰める。 */
  remove() {
    const cells = this.cells(this.pos);
    if (!cells.length) return;
    const old = cells.map(i => this.m.screen.at(i));
    cells.forEach((i, n) => this.cell(i, old[n + 1] ?? 0x20));
    this.end = cells.at(-1);
  }
  /** LIST の行を直していて、終わりが新しい段に入ったら、その段から下を 1 段下げて空ける。 */
  grow() {
    if (!this.indent || this.column(this.end) !== this.indent) return;
    const { screen } = this.m,
      row = Math.floor(this.end / Columns);
    if (row >= Rows) return;
    for (let i = Cells - 1; i >= (row + 1) * Columns; i--) this.cell(i, screen.at(i - Columns));
    screen.clearRow(row);
  }

  // ---- カーソル --------------------------------------------------------------------------------
  /** カーソルを描く。 */
  showCursor() {
    const { pos, m } = this;
    if (pos >= Cells) return;
    const col = pos % Columns,
      row = Math.floor(pos / Columns);
    if (this.colon) {
      if (m.keys.blink) this.hideCursor();
      else m.screen.drawGlyph(col, row, [0, 0, 0, 0, 0, 0]);
    } else if (pos >= this.end) m.screen.drawGlyph(col, row, m.r8(Sys.Shift) & Lamp.Kana ? Glyph.Kana : Glyph.End);
    else if (m.keys.blink) this.hideCursor();
    else m.screen.drawGlyph(col, row, this.insert ? Glyph.Insert : Glyph.Over);
  }
  /** カーソルのマスを、画面の文字に戻す。 */
  hideCursor() {
    this.m.screen.redraw(this.pos);
  }
  /** 一番上の行に、知らせを反転で重ねて出す（画面の文字は変えない。次のキーで消える）。 @param {string} text */
  showOverlay(text) {
    const { m } = this,
      style = m.r8(Sys.Style);
    m.w8(Sys.Style, style | 0x40);
    codesOf(text).forEach((code, col) => m.screen.draw(col, 0, code));
    m.w8(Sys.Style, style);
    this.overlay = true;
  }
  clearOverlay() {
    if (!this.overlay) return;
    this.overlay = false;
    for (let i = 0; i < Columns; i++) this.m.screen.redraw(i);
  }
  /** カーソルを出して 1 キー待つ。 */
  *key() {
    const { keys } = this.m;
    let drawn = null;
    const key = yield* keys.get({
      lamps: true,
      prompt: this.kind === "prompt",
      idle: () => {
        if (drawn === keys.blink) return;
        drawn = keys.blink;
        this.showCursor();
      },
    });
    this.hideCursor();
    this.clearOverlay();
    return key;
  }

  // ---- 行を 1 つ読む ---------------------------------------------------------------------------
  /**
   * 行を読む。印を出して待つなら、start と end を印の範囲にしておく。
   * @param {"prompt" | "input"} kind
   * @param {"mark" | "edit" | "open"} phase 始め方。open は、今の出力の位置から。
   * @param {{a: number, b: number}} [first] もう読んだキー（phase が open のとき）。
   * @returns {Generator<unknown, {text: string} | {a: number, b: number}>} 打った行か、ほかが受け持つキー。
   */
  *read(kind, phase, first) {
    this.kind = kind;
    if (phase === "open") this.open();
    else this.phase = phase;
    if (phase === "mark") this.pos = Cells + 1;
    let result = first ? this.dispatch(first) : null;
    while (!result) {
      const key = yield* this.key();
      result = this.phase === "mark" ? this.firstKey(key) : this.dispatch(key);
      if (!key.a && functionKey(key.b)) yield Tick; // 自分を呼ぶ PF キーで、止まらないように
    }
    this.phase = "";
    this.pos = Cells;
    return result;
  }
  /** 印を出して待っているときのキー。 @returns {object | null} 終わりなら結果。 */
  firstKey(key) {
    const { a, b } = key;
    if (this.kind === "input") {
      if (a === Brk) {
        if (this.m.screen.x) this.m.screen.newline();
        return key;
      }
      if (a === 21) return null;
      if (!a && b >= 0x80 && !FunctionWords.get(b)?.[0]) return null;
      if (!a && (b === 0x25 || b === 0x60 || b === 0x1e)) {
        this.side(b);
        return null;
      }
      this.begin();
      return !a && (b === Code.Caps || b === Code.Kana) ? null : this.dispatch(key);
    }
    if (!a && b === Code.Kana) {
      this.begin();
      return null;
    }
    const { recall } = this.basic;
    if (!a && b === Code.Caps) return { a: 0, b: 0 };
    this.basic.recall = null;
    if (recall) {
      if (a === Right || a === Left) {
        this.recallLine(recall, a);
        return null;
      }
      const result = recall.value && this.useValue(recall, key);
      if (result) return result === true ? null : result;
    }
    if (a ? a < 0x20 && !Starting.has(a) : !StartingPairs.has(b) && !functionKey(b) && !FunctionWords.get(b)?.[0]) {
      this.side(b);
      return { a: 0, b: 0 };
    }
    this.begin();
    return this.dispatch(key);
  }
  /** ← →：直前に実行した行を呼び戻す。 */
  recallLine({ body, error }, key) {
    const { text, column } = listing(body, error ?? -1);
    this.begin();
    this.putText(text);
    if (error !== undefined) {
      const back = text.length - column,
        at = this.end - back;
      this.pos = at < this.start ? this.start : at;
    } else if (key === Right) this.pos = this.start;
  }
  /** 値が出た直後の、記号か関数のキー。 @returns {boolean | object} 使わなければ false。 */
  useValue({ value, isText }, key) {
    const [word, use] = key.a ? ["", Use.Next] : (FunctionWords.get(key.b) ?? ["", Use.Word]);
    if (key.a ? !Operators.includes(key.a) : use === Use.Word) return false;
    this.begin();
    if (use === Use.Run && !isText) {
      this.putText(`${word} ${value}`);
      return this.dispatch({ a: Enter, b: 0 });
    }
    this.putText(value);
    if (key.a) return this.dispatch(key) ?? true;
    this.putText(word);
    return true;
  }
  /** 行の入力を変えずに働くキー：SHIFT+. は角度の単位を替える。CTRL+0 はキーの音（音は出さないので何もしない）。 */
  side(b) {
    if (b === 0x1e && !this.basic.running) this.basic.nextAngle();
  }

  // ---- 入力中のキー ----------------------------------------------------------------------------
  /** 入力中のキーの働き。 @returns {object | null} 入力を終えるなら結果。 */
  dispatch(key) {
    const { a, b } = key;
    if (!a) return this.dispatchPair(b);
    switch (a) {
      case Enter:
        return this.enter();
      case Brk:
        return this.stop();
      case 8:
        if (this.pos === this.start) return null;
        this.pos = this.previous(this.pos);
        this.remove();
        return null;
      case 0x7f:
        this.remove();
        return null;
      case 12:
        if (this.kind === "prompt") return key;
        this.restart();
        return null;
      case Right:
        if (this.pos < this.end) this.pos = this.next(this.pos);
        return null;
      case Left:
        if (this.pos > this.start) this.pos = this.previous(this.pos);
        return null;
      case 0x12:
        this.insert = !this.insert;
        return null;
      case Up:
      case Down:
      case 10:
        return this.vertical(a === Up ? Up : Down);
      case 5:
        this.cut();
        return null;
      case 11:
        this.home();
        return null;
      case 24:
        this.pos = this.end;
        return null;
      case 21:
        return this.undo();
    }
    if (a >= 0x20) this.put(a);
    return null;
  }
  /** 2 バイトのコードの働き。 */
  dispatchPair(b) {
    const key = { a: 0, b },
      n = functionKey(b),
      word = FunctionWords.get(b);
    if (n) this.m.keys.expand(this.basic.keyText(n));
    else if (word) return this.functionWord(word);
    else if (b === 0x3d || b === 0x3e || b === 0x5e) this.home();
    else if (b === 0x3c || b === 0x5f) this.pos = this.end;
    else if (this.kind === "input") this.side(b);
    else if (b === 0x90 || b === 0xb0) this.m.keys.feed.unshift(...codesOf(this.basic.answerText()));
    else if (b === 0x3f) return this.end > this.start ? ((this.pos = this.end), null) : this.vertical(Down);
    else if (b === Code.Basic) {
      if (this.end === this.start) return key;
      this.basic.toggleMode();
    } else if ([Code.Off, Code.Menu, Code.ShiftBasic, 0x2c].includes(b)) return key;
    else this.side(b);
    return null;
  }
  /** 関数のキー：語を入れる。打ってあるのが数 1 つだけなら、「語 数」にして実行する。 */
  functionWord([word, use]) {
    const text = this.kind === "prompt" && !this.indent && !this.basic.auto && (use & 1) === 1 ? this.text.trim() : "",
      digits = /^[-+ ]*/.exec(text)[0].length,
      number = text && /^[0-9.]/.test(text.slice(digits)) ? parse(text, digits) : null;
    if (number && number.end === text.length) {
      this.erase();
      this.putText(`${word} ${text}`);
      return this.enter();
    }
    this.putText(word);
    return null;
  }
  /** 入力の初めへ。空なら、印（INPUT の ?）を消す。 */
  home() {
    this.pos = this.start;
    if (this.end === this.start && this.pos < Cells) this.cell(this.pos, 0x20);
  }
  /** INPUT の C・CE：打った文字を消す。 */
  restart() {
    this.erase();
    if (!this.question) return;
    this.cell(this.start, 0x3f);
    this.end = this.start + 1;
    this.phase = "mark";
    this.pos = Cells + 1;
  }
  /** CTRL+U：入力をやめる。 */
  undo() {
    if (this.kind === "input") {
      this.restart();
      return null;
    }
    if (this.indent) return { a: Brk, b: 0 };
    this.erase();
    this.basic.auto = false;
    this.moveTo(this.start);
    return { a: 0, b: 0 };
  }
  /** ENTER：行を返し、出力の位置を次の行にする。 */
  enter() {
    const { screen } = this.m,
      { text, start, end } = this;
    if (end === start && !this.pre) {
      this.moveTo(start);
      if (screen.x) screen.newline();
      return { text: "" };
    }
    /** 入力の初めの段（入れた行を出し直すため）。 */
    this.row = Math.floor(start / Columns);
    this.moveTo(end % Columns ? end : end - 1);
    screen.newline();
    return { text };
  }
  /** ON/BRK：プロンプトでは打った行を消す。INPUT では残して改行する。 */
  stop() {
    if (!this.indent) {
      if (this.kind === "prompt") {
        this.erase();
        this.moveTo(this.start);
      } else {
        this.moveTo(this.end);
        this.m.screen.newline();
      }
    }
    return { a: Brk, b: 0 };
  }
  /** ↑ ↓：段を移る。プロンプトで何も打っていなければ、呼んだ側が受け持つ。 @param {number} key Up か Down。 */
  vertical(key) {
    const row = i => Math.floor(i / Columns),
      { start, end, pos } = this;
    if (end === start) {
      if (this.kind === "input") return null;
      if (this.basic.mode === Mode.Pro || (key === Down && this.basic.cont)) return { a: key, b: 0 };
      if (key === Down) this.cell(start, 0x3e);
      return null;
    }
    if (key === Up) {
      if (row(pos) === row(start)) return this.indent ? { a: Up, b: 0 } : null;
      this.pos = this.fix(Math.max(start, pos - Columns));
    } else {
      if (row(pos) >= row(this.indent ? this.previous(end) : end)) return this.indent ? { a: Down, b: 0 } : null;
      this.pos = this.fix(Math.min(end, pos + Columns));
    }
    return null;
  }

  // ---- プロンプトの印 --------------------------------------------------------------------------
  /** 今の行の左端に印を出す（画面を送ってから）。 @param {number} code */
  mark(code) {
    this.m.screen.settle();
    this.start = this.here;
    this.end = this.start + 1;
    this.cell(this.start, code);
  }
  /** 印を出さずに待つ。 */
  noMark() {
    this.start = this.end = Math.min(this.here, Cells);
  }
}

/** 打った行を、直接実行か行として読む。 */
export function readLine(text, numbered) {
  try {
    return tokenize(text, numbered);
  } catch (error) {
    if (error instanceof BasicError) return { error: error.number };
    throw error;
  }
}
