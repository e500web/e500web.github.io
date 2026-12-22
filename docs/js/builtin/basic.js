// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC：プロンプト、文を順に実行するところ、エラーと中断。文ごとの働きは statements.js。
//
// 実行の位置（pos）は RAM の番地で、中間コードを毎回 RAM から読む（機械語がプログラムを書き換えることがある）。
// 区画が動いたときは moved() が呼ばれるので、番地を持つものをすべて直す。
import { FunctionBlock } from "./blocks.js";
import { codesOf, textOf } from "./bytes.js";
import { Editor, readLine } from "./editor.js";
import { BasicError, Fault, Finish, syntax } from "./errors.js";
import { AngleUnit, Expressions, NeedKeys } from "./expr.js";
import { Code, Lamp, functionKey } from "./keys.js";
import { ListView } from "./listview.js";
import { Im, Mode, R, Tick, ms } from "./cpu.js";
import { fromBytes, toBytes, toInt, zero } from "./num.js";
import { plainText, showsMinus } from "./print.js";
import { Program } from "./program.js";
import { Columns, Sys } from "./screen.js";
import { StatementTime, Statements } from "./statements.js";
import { Errors } from "./tables.js";
import { LastLine, Mark, T } from "./tokenizer.js";
import { Type, Variables } from "./vars.js";

const Comma = 0x2c;
/** 表示シンボル（Sys.Mode）のビット。 */
const Busy = 1,
  Double = 8;
/** BASIC の作業域の中の、WAIT の値。 */
const WaitAt = 0x8a;
/** FOR と GOSUB の枠の大きさの合計の上限と、枠の大きさ（実機と同じだけ重ねられるようにする）。 */
const MostNesting = 252,
  FrameSize = { for: 24, gosub: 7 };

/** BASIC。 */
export class Basic {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
    this.vars = new Variables(m);
    this.expr = new Expressions(this);
    this.program = new Program(m);
    this.editor = new Editor(this);
    this.view = new ListView(this);
    /** RCL で出す、最後の答え（なければ null）。 */
    this.answer = null;
    this.start();
  }
  /** 実行の状態を、電源を入れたときに戻す。 */
  start() {
    this.mode = Mode.Run;
    /** 読んでいる位置、実行中の行の番地（0 は直接実行）、今の文の初め。 */
    this.pos = this.line = this.stmt = 0;
    /** 今の文の初めの、出力の位置。 */
    this.at = [0, 0];
    /** "prompt"：入力を待っている、"statement"：文を実行している。 */
    this.phase = "prompt";
    this.running = false;
    /** 次のプロンプトに「>」を出すか。 */
    this.mark = true;
    this.recall = null;
    this.auto = false;
    this.trace = false;
    /** 行を離れたので番号を出す行（0 はなし）と、次に離れるときは出さない印。 */
    this.traceLine = 0;
    this.skipTrace = false;
    /** 1 文ずつの実行（null はふつう）。{line}：実行した文の行（まだなら null）。 */
    this.step = null;
    /**
     * 今の文の仕事がどこまで済んだか（状態を戻したとき、どこから続けるか）。null：まだ（文の初めから）、
     * 0 以上：済んで、あとは WAIT の待ちがこの数だけ、-1：済んで、あとは ENTER の待ち、"end"：実行も終わった。
     */
    this.left = null;
    /** BEEP の間は止めている割り込みの、もとの IMR（止めていなければ null）。 */
    this.interrupts = null;
    /** 直前の文が、ほかの所へ飛んだか。 */
    this.jumped = false;
    /** OFF キーで電源を切っているか（入れたあとに afterOff() をする）。 */
    this.off = false;
    this.cost = 0;
    this.depth = 0;
    this.typed = [];
    this.typedAt = 0;
    this.using = { number: null, text: null };
    /** グラフィックの位置と、前の線の終わり。 */
    this.dot = { x: 0, y: 7 };
    this.lineEnd = { x: 0, y: 0 };
    /** 0：ふつう、1：LOCATE の後、2：「,」で終わった PRINT の後。 */
    this.located = 0;
    this.waitKey = false;
    this.resetRun();
  }
  /** RUN、NEW で戻すもの。 */
  resetRun() {
    /** FOR と GOSUB の枠。 */
    this.stack = [];
    /** CONT で続ける所（{pos, line}）。 */
    this.cont = null;
    /** READ の続き（{line, pos, scan}）。 */
    this.data = null;
    /** ON ERROR GOTO の行番号（0 はなし）と、処理の中か（{number: 行番号, offset: 行の中の位置}）。 */
    this.handler = 0;
    this.resuming = null;
    this.lastError = { number: 0, line: 0 };
  }
  /** RUN、LOAD の ,R、CHAIN の前の準備。 */
  prepareRun() {
    this.program.restore();
    this.m.files.finish();
    this.vars.reset();
    this.vars.charge(0);
    this.allDouble = false;
    this.resetRun();
    this.wait = 0;
    this.waitKey = false;
    this.using = { number: null, text: null };
    this.dot = { x: 0, y: 7 };
  }
  /** 保存する状態。 */
  state() {
    const plain = v => (v === null ? null : toBytes(v));
    const { mode, pos, line, stmt, at, phase, running, mark, auto, trace, step, located, waitKey } = this;
    return {
      ...{ mode, pos, line, stmt, at, phase, running, mark, auto, trace, step, located, waitKey },
      ...{ using: this.using, dot: this.dot, lineEnd: this.lineEnd, typed: this.typed },
      ...{ traceLine: this.traceLine, skipTrace: this.skipTrace, left: this.left, jumped: this.jumped, off: this.off },
      interrupts: this.interrupts,
      stack: this.stack.map(({ limit, step, ...frame }) => frame),
      ...{ cont: this.cont, data: this.data, handler: this.handler, resuming: this.resuming },
      ...{ lastError: this.lastError, marked: this.view.marked, seed: this.expr.seed },
      answer: plain(this.answer),
      recall: this.recall && { ...this.recall, body: [...this.recall.body] },
      frames: this.stack.map(f => (f.limit ? { limit: plain(f.limit), step: plain(f.step) } : null)),
      vars: this.vars.state(),
      editor: this.editor.state(),
    };
  }
  /** 保存した状態に戻す。 */
  restore({ vars, editor, marked, seed, answer, frames, ...rest }) {
    const value = bytes => bytes && fromBytes(i => bytes[i]);
    this.start();
    Object.assign(this, rest);
    this.stack.forEach((f, i) => {
      if (frames[i]) Object.assign(f, { limit: value(frames[i].limit), step: value(frames[i].step) });
    });
    this.answer = value(answer);
    this.vars.restore(vars);
    Object.assign(this.editor, editor);
    this.view.marked = marked;
    this.expr.seed = seed;
  }

  // ---- 起動 ------------------------------------------------------------------------------------
  /** リセットのあと（machine.boot() から）。 @param {boolean} warm RAM の中身が使えたか。 */
  boot(warm) {
    this.start();
    this.answer = null;
    if (!warm) this.vars.clear();
    else this.vars.types.fill(Type.Single); // RAM が無事なら、変数と配列は残し、DEFDBL の指定だけ消す（純正と同じ）
    this.m.w16(this.m.i24(Im.BasicWork) + WaitAt, 0);
  }
  /** RAM を作り直したとき。 */
  cold() {
    this.vars.reset();
  }
  /** BASIC の働き：プロンプトから始める。 */
  *main() {
    this.start();
    this.setMode(Mode.Run);
    this.m.screen.clear();
    yield* this.prompts();
  }
  /** OFF キーで切った電源が入ったあと：RUN モードにして画面を消す（CONT・GOSUB・エラーの扱いなどは残す）。 */
  afterOff() {
    const { m } = this;
    m.screen.symbol(Sys.Shift, 0xff, Lamp.Caps);
    const { cont, stack, lastError, handler, data } = this;
    this.start();
    Object.assign(this, { cont, stack, lastError, handler, data });
    this.off = false;
    this.wait = 0;
    this.setMode(Mode.Run);
    m.screen.clear();
  }
  /** 保存した状態からの続き。 @param {boolean} calling 機械語を呼んでいる途中か（戻ったときに進められる）。 */
  *resume(calling) {
    if (this.off) {
      this.afterOff();
      yield* this.prompts();
      return;
    }
    if (this.phase === "prompt") {
      const { editor } = this;
      let got = null;
      if (editor.phase) {
        const { start, end, pos, pre, insert, indent, phase, kind } = editor;
        editor.phase = phase;
        Object.assign(editor, { start, end, pos, pre, insert, indent });
        got = yield* editor.read(kind, phase);
      }
      yield* this.prompts(got);
      return;
    }
    yield* this.execute(calling ? "call" : "redo");
    yield* this.prompts();
  }
  /** 入力を待って実行することを繰り返す。 @param {object | null} [got] もう読んだ入力。 */
  *prompts(got = null) {
    for (;;) {
      this.phase = "prompt";
      this.running = false;
      this.step = null;
      this.busy(false);
      got ??= yield* this.readPrompt();
      if (got.text === undefined) yield* this.command(got);
      else if (got.text) yield* this.enter(got.text);
      got = null;
    }
  }
  /** プロンプトで 1 行読む。 */
  *readPrompt() {
    const { editor, m, view } = this;
    if (this.located === 2) this.located = 0;
    if (m.screen.x) m.screen.newline();
    if (this.auto) {
      const number = this.autoNumber;
      m.screen.print(`${number} `);
      const start = editor.here - String(number).length - 1;
      editor.plain();
      Object.assign(editor, { start, end: editor.here, pos: editor.here });
      return yield* editor.read("prompt", "edit");
    }
    if (view.marked && this.mode === Mode.Pro) {
      const got = yield* view.loop();
      if (got) return got;
    }
    view.marked = null;
    if (this.mark) editor.mark(0x3e);
    else editor.noMark();
    this.mark = true;
    return yield* editor.read("prompt", "mark");
  }
  /** 行でない入力（ON/BRK、C・CE、BASIC キーなど）。 */
  *command({ a, b }) {
    const { m, program, view } = this;
    if (a === 3) this.auto = false;
    else if (a === 12) {
      this.auto = false;
      this.mark = true;
      m.screen.clear();
    } else if (b === Code.Basic) this.toggleMode();
    else if (b === 0x2c) {
      this.auto = this.trace = false;
      this.waitKey = false;
      this.wait = 0;
      this.using = { number: null, text: null };
      m.screen.clear();
    } else if (b === Code.Off) {
      this.off = true; // 切ったまま保存して戻したときも、入れたあとに afterOff() をする
      yield* m.keys.powerOff();
      this.afterOff();
    } else if (a === 0x1f || a === 0x1e) {
      if (this.mode === Mode.Run) {
        this.step = { line: null };
        yield* this.continue();
      } else if (!program.empty) {
        if (a === 0x1f) view.showDown(program.first);
        else view.showUp([...program.lines()].at(-1));
      }
    }
  }
  /** 打った行を、プログラムに入れるか、直接実行する。 */
  *enter(text) {
    const { m } = this,
      { number, body, error } = readLine(text.replace(/ +$/, ""), this.mode === Mode.Pro);
    this.recall = null;
    m.keys.takeBreak();
    if (error) {
      this.report(error);
      return;
    }
    if (number !== null) {
      try {
        this.store(number, body);
      } catch (fault) {
        if (!(fault instanceof BasicError)) throw fault;
        this.report(fault.number);
      }
      return;
    }
    const { direct } = m.system;
    m.store(direct, [...body, Mark.End, 0xff]);
    this.line = 0;
    this.pos = direct;
    this.recall = { body };
    yield ms(8);
    yield* this.execute();
  }
  /** プログラムが変わったので、行を指すもの（FOR・GOSUB の枠、CONT、READ、ON ERROR、RESUME）を消す。 */
  forgetPlaces() {
    this.stack = [];
    this.cont = this.data = this.resuming = null;
    this.handler = 0;
  }
  /** 行をプログラムに入れて、出し直す。 */
  store(number, body) {
    const { program, view, editor } = this;
    program.store(number, body);
    this.forgetPlaces();
    let at = program.find(number);
    if (program.atEnd(at)) at = program.previous(at) ?? at;
    if (program.atEnd(at)) {
      this.auto = false;
      return;
    }
    const next = this.auto ? number + this.autoStep : 0,
      line = next && next <= LastLine ? program.find(next) : null,
      exists = line !== null && !program.atEnd(line) && program.number(line) === next;
    // AUTO の次の番号の行がもうあれば、1 段上に出して、その行に印を移す
    view.showAt(exists ? Math.max(0, editor.row - 1) : editor.row, at);
    if (!next) return;
    this.autoNumber = next;
    if (exists) view.down();
    else view.marked = null;
    if (exists || next > LastLine) this.auto = false;
  }

  // ---- 実行 ------------------------------------------------------------------------------------
  /**
   * 今の位置から、終わるまで実行する。
   * @param {"" | "redo" | "call"} [how] redo：状態を戻したので、今の文の続き（left）から、call：呼んだ機械語が戻った。
   */
  *execute(how = "") {
    this.phase = "statement";
    if (how === "redo" && this.left === "end") return;
    for (;;) {
      try {
        yield* this.statements(how);
        this.finishProgram();
        return;
      } catch (error) {
        how = "";
        if (error instanceof Finish) {
          this.mark = error.mark;
          this.left = "end";
          yield Math.max(1, Math.round(this.cost));
          return;
        }
        if (!(error instanceof BasicError)) throw error;
        if (!this.handle(error.number, error.line)) {
          this.report(error.number, error.line);
          return;
        }
      }
    }
  }
  /** プログラムか、直接実行の行の終わりに来た。 */
  finishProgram() {
    if (!this.running) return;
    this.cont = null;
    if (this.step) {
      if (this.m.screen.x) this.m.screen.newline();
      this.editor.showOverlay(`Step in ${this.program.number(this.step.line ?? this.line)}`);
      this.mark = false;
    }
  }
  /** 文を順に実行する。 */
  *statements(how) {
    const { expr, m } = this;
    let typed = [];
    if (how === "call") {
      this.callReturned();
      this.checkEnd();
    } else if (how === "redo" && this.left === null) {
      this.pos = this.stmt;
      if (this.editor.phase) {
        // INPUT の途中：初めの値からなので、前に打った値も、打ちかけの文字も消す
        const { editor, at } = this;
        editor.start = Math.min(editor.start, at[1] * Columns + at[0]);
        editor.erase();
      }
      m.screen.move(...this.at);
      typed = this.typed;
    } else if (how === "redo") {
      yield* this.waitLeft();
      if (!this.jumped) this.checkEnd();
    }
    this.left = 0;
    for (;;) {
      if (this.traceLine) yield* this.showTrace();
      if (m.keys.takeBreak()) this.interrupt();
      const code = expr.peek();
      if (code === 0x3a) {
        this.pos++;
        continue;
      }
      if (code === Mark.End) {
        if (!this.running) return;
        if (!this.enterLine(this.line ? this.program.next(this.line) : this.pos + 1)) {
          if (this.traceLine) yield* this.showTrace();
          return;
        }
        continue;
      }
      if (this.step) {
        if (this.step.line !== null) this.stopStep();
        this.step.line = this.line;
      }
      this.stmt = this.pos;
      this.at = [m.screen.x, m.screen.y];
      this.typed = typed;
      typed = [];
      this.cost = 0;
      this.left = null;
      yield* this.one();
      this.left = 0;
      yield Math.max(1, Math.round(this.cost));
    }
  }
  /** 文を 1 つ実行する。INPUT$ があれば、キーを読んでから、もう一度初めから。 */
  *one() {
    for (;;) {
      try {
        this.typedAt = 0;
        this.jumped = false;
        const work = this.statement();
        if (work) yield* work;
        if (!this.jumped) this.checkEnd();
        return;
      } catch (error) {
        if (!(error instanceof NeedKeys)) throw error;
        yield Math.max(1, Math.round(this.cost));
        this.cost = 0;
        this.typed.push(yield* this.readKeys(error.count));
        this.pos = this.stmt;
      }
    }
  }
  /** 今の位置の文を始める。 @returns {Iterator | void} 待つことのある文はジェネレーター。 */
  statement() {
    const { expr } = this,
      code = expr.peek();
    if (code === Mark.Keyword) {
      const token = expr.byte(this.pos + 1),
        work = Statements.get(token);
      if (!work) {
        if (this.running) syntax();
        return this.showValue();
      }
      this.pos += 2;
      if (!this.running && (token === T.BTEXT$ || token === T.BDATA$) && expr.peek() !== 0x3d) return this.showValue();
      this.cost += ms(StatementTime.get(token) ?? 1);
      return work(this);
    }
    if (code === 0x27) {
      this.pos++;
      return this.skipRest();
    }
    if (code < 0x41 || code > 0x5a) return this.showValue();
    if (!this.running) {
      expr.variablePeek();
      if (expr.peek() !== 0x3d) return this.showValue();
      if (this.mode === Mode.Pro) throw new BasicError(Fault.Mode);
      this.pos = this.stmt;
    }
    return this.assign();
  }
  /** 文の後ろが「:」か行の終わりか ELSE であることを確かめる。 */
  checkEnd() {
    const code = this.expr.peek();
    if (code === 0x3a || code === Mark.End) return;
    if (!this.expr.word(T.ELSE)) syntax();
    this.skipRest();
  }
  /** 文の終わりにいるか。 */
  atEnd() {
    const code = this.expr.peek();
    return code === 0x3a || code === Mark.End || this.expr.atWord(T.ELSE);
  }
  /** 行の終わりまで飛ばす（ELSE と注釈の後ろ）。 */
  skipRest() {
    const { expr } = this;
    if (expr.byte(this.pos) === Mark.Skip) {
      const end = this.pos + expr.byte(this.pos + 1);
      if (expr.byte(end) === Mark.End) {
        this.pos = end;
        return;
      }
    }
    while (expr.byte(this.pos) !== Mark.End) this.pos++;
  }
  /** 文の終わりまで飛ばす。 */
  skipStatement() {
    const { expr } = this;
    while (!this.atEnd()) {
      const code = expr.byte(this.pos);
      if (code === 0x22) {
        do this.pos++;
        while (expr.byte(this.pos) !== 0x22 && expr.byte(this.pos) !== Mark.End);
        if (expr.byte(this.pos) === 0x22) this.pos++;
      } else if (code === Mark.Number) this.pos += expr.byte(this.pos + 1) & 1 ? 13 : 8;
      else if (code === Mark.Line || code === Mark.Label || code < 4)
        this.pos += 3; // 0〜3 は行の位置に変わった飛び先
      else if (code === Mark.Keyword || code === Mark.Skip) this.pos += 2;
      else this.pos++;
    }
  }
  /** 代入（LET）。「,」で続けられる。 */
  assign() {
    while (this.assignOne());
  }
  /** 代入を 1 つ。 @returns {boolean} 後ろに「,」があるか。 */
  assignOne() {
    const { expr, vars } = this,
      place = expr.variable(true);
    expr.expect(0x3d);
    const value = expr.logic();
    this.cost += ms(typeof value === "string" ? 2.1 : 1.5);
    vars.set(place, value);
    if (expr.accept(Comma)) return true;
    if (this.running || place.type === Type.String) return false;
    this.answer = vars.get(place);
    if (expr.peek() === Mark.End) this.showNumber(value.hex ? value : this.answer);
    return false;
  }
  /** 直接実行の、式だけの文：値を出す。 */
  showValue() {
    const { expr, m } = this;
    if (this.running) syntax();
    let first = m.system.direct;
    while (m.r8(first) === 0x20) first++;
    if (this.stmt !== first) syntax();
    this.pos = this.stmt;
    const value = expr.logic();
    if (expr.peek() !== Mark.End) syntax();
    if (typeof value === "string") {
      for (const c of value) m.screen.write(c.charCodeAt(0)); // 制御コードも働く
      m.screen.newline();
      this.mark = false;
      this.recall = { ...this.recall, value: value.slice(-Columns).trim(), isText: true };
    } else {
      this.answer = expr.plain(value);
      this.showNumber(value);
    }
    this.jumped = true;
    throw new Finish(false);
  }
  /** 値を行の右に寄せて出し、次のプロンプトの「>」を出さない。 */
  showNumber(value) {
    const { screen } = this.m,
      text = this.valueText(value);
    screen.print(text.padStart(Columns - screen.x));
    screen.newline();
    this.recall = { ...this.recall, value: text, isText: !!value.hex };
    throw new Finish(false);
  }
  /** 値の文字（倍精度で指数のないものには # を付ける）。 */
  valueText(value) {
    const text = plainText(value);
    return (showsMinus(value) ? "-" : "") + text + (value.double && !value.hex && !text.includes("D") ? "#" : "");
  }
  /** RCL で打ったことにする文字。 */
  answerText() {
    return this.valueText(this.answer ?? zero());
  }

  // ---- 飛び先 ----------------------------------------------------------------------------------
  /**
   * 行の初めから実行する。
   * @param {number} at 行の番地。
   * @returns {boolean} プログラムの終わりなら false。
   */
  enterLine(at) {
    const { expr } = this;
    this.leaveLine();
    this.jumped = true;
    if (this.program.atEnd(at)) return false;
    this.line = at;
    this.pos = at + 3;
    const code = expr.peek();
    if (code === 0x22) {
      do this.pos++;
      while (expr.byte(this.pos) !== 0x22 && expr.byte(this.pos) !== Mark.End);
      if (expr.byte(this.pos) === 0x22) this.pos++;
    } else if (code === 0x2a) {
      this.pos++;
      const first = expr.byte(this.pos);
      if (first !== Mark.End && (first < 0x41 || first > 0x5a)) {
        this.stmt = this.pos;
        syntax();
      }
      this.skipLabel();
    }
    return true;
  }
  /** トレース中なら、離れる行の番号を出すことにする。 */
  leaveLine() {
    if (!this.trace || !this.running || !this.line) return;
    if (this.skipTrace) this.skipTrace = false;
    else this.traceLine = this.program.number(this.line);
  }
  /** NEXT と RETURN で戻る所が行の終わりなら、今の行の番号を出す。 */
  traceReturn(pos) {
    if (!this.trace || this.m.r8(pos) !== Mark.End) return;
    this.leaveLine();
    this.skipTrace = true;
  }
  /** プログラムの行へ飛ぶ（直接実行なら、プログラムを始める）。 */
  jump(at) {
    if (!this.running) {
      this.leaveLine();
      this.running = true;
      this.line = 0;
      this.recall = null;
      this.busy(true);
    }
    if (!this.enterLine(at)) {
      this.finishProgram();
      throw new Finish();
    }
  }
  /** ラベルの名前の文字か。 */
  labelChar(code) {
    return ![0x3a, Mark.End, 0x20, 0x2c, 0x2d].includes(code);
  }
  skipLabel() {
    while (this.labelChar(this.expr.byte(this.pos))) this.pos++;
  }
  /**
   * 行の指定（行番号、*ラベル、式）を読む。
   * @returns {number} 行の番地。
   * @throws {BasicError} なければ Undefined line。
   */
  target() {
    const { expr, program, m } = this,
      code = expr.peek();
    if (code === Mark.Line) {
      this.pos += 3;
      return program.line((expr.byte(this.pos - 2) << 8) | expr.byte(this.pos - 1));
    }
    if (code < 4) {
      this.pos += 3;
      return m.i24(Im.Text) + ((code << 16) | m.r16(this.pos - 2)) + 1; // code は位置の上の桁
    }
    if (code === 0x2a) {
      this.pos++;
      const mark = expr.byte(this.pos);
      if (mark === Mark.Label || mark < 4) this.pos += 3;
      const start = this.pos;
      this.skipLabel();
      this.cost += ms(0.35);
      if (mark < 4) return m.i24(Im.Text) + ((mark << 16) | m.r16(start - 2)) + 1;
      return this.findLabel(0x2a, [...m.read(start, this.pos - start)]);
    }
    const value = expr.logic();
    if (typeof value === "string") return this.findLabel(0x22, codesOf(value));
    return program.line(toInt(expr.plain(value), 0, 65535, Fault.UndefinedLine));
  }
  /** 行の頭のラベルを探す。 @param {number} mark * か "。 @param {number[]} name */
  findLabel(mark, name) {
    const { program, m } = this;
    if (name.length)
      for (const line of program.lines()) {
        let at = line + 3;
        while (m.r8(at) === 0x20) at++;
        if (m.r8(at++) !== mark || name.some((c, i) => m.r8(at + i) !== c)) continue;
        const after = m.r8(at + name.length);
        if (mark === 0x22 ? after === 0x22 || after === Mark.End : !this.labelChar(after)) return line;
      }
    throw new BasicError(Fault.UndefinedLine);
  }
  /** 枠を積む。 */
  pushFrame(frame) {
    const size = [...this.stack, frame].reduce((sum, f) => sum + FrameSize[f.kind], 0);
    if (size > MostNesting) throw new BasicError(Fault.Nesting);
    this.stack.push({ ...frame, line: this.line, pos: this.pos });
  }
  /** GOSUB。 */
  gosub(at) {
    this.pushFrame({ kind: "gosub" });
    this.jump(at);
  }

  // ---- 使える所 --------------------------------------------------------------------------------
  /** プログラムの中だけの文。 */
  needProgram() {
    if (!this.running) throw new BasicError(Fault.DirectCommand);
  }
  /** 直接実行だけの文。 */
  needDirect() {
    if (this.running) throw new BasicError(Fault.DirectCommand);
  }
  needMode(mode) {
    if (!this.running && this.mode !== mode) throw new BasicError(Fault.Mode);
  }

  // ---- 終わり、エラー、中断 --------------------------------------------------------------------
  /**
   * ON ERROR GOTO があれば、そこへ飛ぶ。
   * @param {number} number エラーの番号。 @param {number} [errorLine] エラーになった行（ERL。ふつうは今の行）。
   * @returns {boolean} 飛んだか。
   */
  handle(number, errorLine = this.line) {
    if (!this.running || number < 2 || !this.line) return false;
    const { program } = this;
    this.lastError = { number, line: program.number(errorLine) };
    if (this.resuming || !this.handler) return false;
    const at = program.find(this.handler);
    if (program.atEnd(at) || program.number(at) !== this.handler) return false;
    this.resuming = { number: program.number(this.line), offset: this.stmt - this.line }; // ERL ではなく、今の行に戻る
    return this.enterLine(at);
  }
  /**
   * エラーを出して止まる。
   * @param {number} number 0 は Break、1 は画面を消すだけ。 @param {number} [at] 「in」で出す行（ふつうは今の行）。
   */
  report(number, at = this.line) {
    const { screen } = this.m;
    this.auto = false;
    this.expr.source = null;
    if (!this.running && this.recall) this.recall.error = this.pos - this.m.system.direct;
    if (this.running || !this.cont) {
      this.stack = [];
      this.cont = null;
    } else while (this.stack.length && !this.stack.at(-1).line) this.stack.pop();
    if (number === 1) {
      screen.clear();
      this.mark = true;
      return;
    }
    if (screen.x) screen.newline();
    const line = at ? `${this.program.number(at)} ` : "Program";
    screen.print((number ? (Errors[number] ?? "Error") : "Break") + (this.running ? ` in ${line}` : ""));
    screen.newline();
    this.mark = false;
  }
  /** ON/BRK か STOP で止める。 */
  interrupt() {
    const { m, running } = this;
    this.cont = running ? { pos: this.pos, line: this.line } : null;
    m.keys.flush();
    if (m.screen.x) m.screen.newline();
    if (running) this.editor.showOverlay(`Break in ${this.program.number(this.line)}`);
    else {
      m.screen.print("Break");
      m.screen.newline();
    }
    throw new Finish(false);
  }
  /** 1 文実行したので止まる。 */
  stopStep() {
    this.cont = { pos: this.pos, line: this.line };
    if (this.m.screen.x) this.m.screen.newline();
    this.editor.showOverlay(`Step in ${this.program.number(this.step.line)}`);
    throw new Finish(false);
  }
  /** CONT。 */
  *continue() {
    if (!this.cont) {
      this.report(Fault.CantContinue);
      return;
    }
    Object.assign(this, this.cont);
    this.cont = null;
    this.recall = null;
    this.running = true;
    this.busy(true);
    yield* this.execute();
  }
  /** 行の番号を右上に反転で出し、約 0.5 秒待つ。 */
  *showTrace() {
    const { m } = this,
      text = ` ${this.traceLine}`.padEnd(6),
      style = m.r8(Sys.Style),
      from = m.system.slowCount;
    this.traceLine = 0;
    m.w8(Sys.Style, style | 0x40);
    for (let i = 0; i < 6; i++) m.screen.draw(34 + i, 0, text.charCodeAt(i));
    m.w8(Sys.Style, style);
    while (m.system.slowCount === from && !m.keys.broken) yield ms(5);
    for (let i = 34; i < Columns; i++) m.screen.redraw(i);
  }

  // ---- 表示とモード ----------------------------------------------------------------------------
  /** 表示シンボル BUSY。 */
  busy(on) {
    const now = this.m.r8(Sys.Mode);
    if (!!(now & Busy) !== on) this.m.screen.symbol(Sys.Mode, Busy, on ? Busy : 0);
  }
  setMode(mode) {
    this.mode = mode;
    this.auto = false;
    this.m.screen.symbol(Sys.Mode, 0xff & ~Double, mode === Mode.Run ? 2 : 4);
  }
  /** BASIC キー：RUN と PRO を切り替える。 */
  toggleMode() {
    this.recall = null;
    this.setMode(this.mode === Mode.Run ? Mode.Pro : Mode.Run);
  }
  /** DBL の表示が出ているか（DEFDBL だけの文）。 */
  get allDouble() {
    return (this.m.r8(Sys.Mode) & Double) !== 0;
  }
  set allDouble(on) {
    this.m.screen.symbol(Sys.Mode, Double, on ? Double : 0);
  }
  /** 角度の単位を決める。 @param {number} unit 98h RAD、99h DEG、9Ah GRAD。 */
  setAngle(unit) {
    const { m } = this;
    m.w8(AngleUnit, unit);
    m.screen.symbol(Sys.Angle, 0x1c, { 0x99: 0x18, 0x98: 4, 0x9a: 0x0c }[unit]);
  }
  nextAngle() {
    this.setAngle({ 0x99: 0x98, 0x98: 0x9a }[this.m.r8(AngleUnit)] ?? 0x99);
  }

  // ---- 待つ ------------------------------------------------------------------------------------
  get wait() {
    return this.m.r16(this.m.i24(Im.BasicWork) + WaitAt);
  }
  set wait(n) {
    this.m.w16(this.m.i24(Im.BasicWork) + WaitAt, n);
  }
  /** AUTO の増分と、次の行番号（BASIC の作業域の中）。 */
  get autoStep() {
    return this.m.r16(this.m.i24(Im.BasicWork) + 0x27);
  }
  set autoStep(n) {
    this.m.w16(this.m.i24(Im.BasicWork) + 0x27, n);
  }
  get autoNumber() {
    return this.m.r16(this.m.i24(Im.BasicWork) + 0x29);
  }
  set autoNumber(n) {
    this.m.w16(this.m.i24(Im.BasicWork) + 0x29, n);
  }
  /** n × 約 16.5 ms 待つ（ON/BRK で止める）。 */
  *pause(n) {
    const { keys } = this.m;
    for (this.left = n; this.left > 0 && !keys.broken; this.left--) yield ms(16.5);
  }
  /** PRINT、GPRINT、PSET、PRESET、LINE の後の、WAIT の待ち。 */
  *afterOutput() {
    this.left = this.waitKey ? -1 : this.wait;
    if (!this.left) return;
    this.busy(true);
    yield* this.waitLeft();
  }
  /** 文の仕事が済んだ後の、残りの待ち（left）。 */
  *waitLeft() {
    if (this.left >= 0) {
      yield* this.pause(this.left);
      return;
    }
    for (;;) {
      const { a } = yield* this.m.keys.get();
      if (a === 13) return;
      if (a === 3) {
        this.m.keys.broken = true;
        return;
      }
    }
  }
  /** INPUT$：キーを count 文字読む。 @returns {Generator<unknown, string>} */
  *readKeys(count) {
    const { keys } = this.m;
    let text = "";
    while (text.length < count) {
      const { a, b } = yield* keys.get({ prompt: true }),
        n = a ? 0 : functionKey(b);
      if (n) {
        keys.expand(this.keyText(n));
        yield Tick;
        continue;
      }
      text += String.fromCharCode(a);
      if (a) continue;
      if (text.length < count) text += String.fromCharCode(b);
      else keys.feed.unshift(b);
    }
    return text;
  }

  // ---- 機械語 ----------------------------------------------------------------------------------
  /**
   * 機械語を呼ぶ（CALL）。文の続きの位置を U に積み、戻ったら U の一番上の位置から続ける。
   * @param {number} address
   * @returns {Generator}
   */
  *call(address) {
    const { m } = this;
    yield Math.max(1, Math.round(this.cost));
    this.cost = 0;
    const u = (m.reg(R.U) - 3) & 0xfffff;
    m.w24(u, this.pos);
    m.set(R.U, u);
    m.wi8(Im.IMR, 0xe3);
    m.wi8(Im.BP, 0xbe);
    m.wi8(Im.PX, 3);
    m.wi8(Im.PY, 0);
    m.set(R.X, 0xf0108);
    m.set(R.Y, address);
    yield { call: address };
    this.callReturned();
  }
  /** 呼んだ機械語が戻った。 */
  callReturned() {
    const { m } = this,
      failed = m.reg(R.F) & 1,
      number = m.reg(R.A);
    this.pos = m.r24(m.reg(R.U)) & 0xfffff;
    m.system.resetStacks();
    m.screen.symbols();
    this.jumped = false;
    if (failed) throw new BasicError(number);
  }
  /**
   * IOCS の SYSTM 43h：機械語から BASIC の文を実行する。A のビット 2 が 0 なら、続く行もプログラムとして動かす。
   * 実行している間、call.outer に BASIC の元の位置を置く（途中で保存したときのため）。
   * @param {object} call 引数と結果（iocs.js の start()）。
   */
  *fromMachine(call) {
    const { m } = this,
      { pos, line, running, stmt, phase, cont, resuming } = this,
      stacks = [R.S, R.U].map(id => [id, m.reg(id)]);
    call.outer = { pos, line, running, stmt, phase, cont, resuming };
    this.pos = call.x;
    this.line = 0;
    this.running = !(call.a & 4);
    if (this.running && m.r8(this.pos) === Mark.End && !this.enterLine(this.pos + 1)) this.pos = call.x;
    try {
      yield* this.statements("");
      call.x = this.pos + 1;
    } catch (error) {
      if (error instanceof BasicError) Object.assign(call, { b: error.number, c: 1, x: this.pos });
      else if (error instanceof Finish) call.x = this.pos + 1;
      else throw error;
    }
    for (const [id, value] of stacks) m.set(id, value);
    Object.assign(this, call.outer);
    call.outer = null;
  }

  // ---- PF キー ---------------------------------------------------------------------------------
  /** PF キーの文字列 10 個（区画がなければ空）。 */
  get keyWords() {
    const body = this.m.blocks.body(FunctionBlock)?.bytes;
    if (!body) return null;
    const words = textOf(body.slice(7)).split("\xff");
    return Array.from({ length: 10 }, (_, i) => words[i] ?? "");
  }
  /** PF キー n（1〜10）の文字列。 */
  keyText(n) {
    return this.keyWords?.[n - 1] ?? "";
  }

  // ---- 区画が動いたとき ------------------------------------------------------------------------
  /** from から to の前までの番地が delta だけ動いた。 */
  moved(from, to, delta) {
    this.movedMany([[from, to, delta]]);
  }
  /** 一度に動いた範囲（前の番地で書いてある）に合わせて、持っている番地を直す。 @param {number[][]} moves */
  movedMany(moves) {
    if (!moves.length) return;
    const fix = a => a + (moves.find(([from, to]) => a >= from && a < to)?.[2] ?? 0);
    for (const item of [this, this.cont, this.data, ...this.stack]) {
      if (!item) continue;
      item.pos = fix(item.pos);
      item.line = fix(item.line);
    }
    this.stmt = fix(this.stmt);
    if (this.step?.line) this.step.line = fix(this.step.line);
  }
}
