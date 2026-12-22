// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の文。キーワードの番号ごとに、Basic を受け取って働く関数を持つ。
//
// 待つことのある文（PRINT、INPUT、BEEP、CALL など）はジェネレーターを返す。文の位置は basic.pos で、キーワードの
// 後ろから始まり、文の終わりで止める。
import { codesOf, upper } from "./bytes.js";
import { FunctionBlock, keyBody } from "./blocks.js";
import { input, pause, print, printUsing, read } from "./console.js";
import { gcursor, gprint, line, pset } from "./drawing.js";
import { BasicError, Fault, Finish, syntax } from "./errors.js";
import * as files from "./filestatements.js";
import { Im, Mode, ms } from "./cpu.js";
import { add, compare, fromInt, round, toInt, toSingle } from "./num.js";
import { LastLine, Mark, T } from "./tokenizer.js";
import { Type } from "./vars.js";

const Comma = 0x2c,
  Minus = 0x2d,
  Star = 0x2a,
  Quote = 0x22;
/** 音の命令の、決まった発振（4 kHz）の SCR のビットと、鳴らす長さ（サイクル）。 */
const ToneBits = 0x30,
  ToneMask = 0x70,
  ToneLevel = 0x10,
  ToneCycles = 237380;
/** 音程と長さを省いたときの値。 */
const UsualPitch = 12,
  UsualLength = 583;
const MostKeyText = 31;

/** 文の初めに数える時間（ミリ秒）。式の時間は、式が別に数える。 */
const Times = {
  ...{
    PRINT: 2.65,
    PAUSE: 2.65,
    INPUT: 10,
    FOR: 2.55,
    NEXT: 1.8,
    GOTO: 0.2,
    GOSUB: 0.45,
    RETURN: 0.23,
    IF: 1.2,
    ON: 1,
    RESUME: 0.4,
  },
  ...{ REM: 0.02, DATA: 0.35, READ: 4.3, RESTORE: 3.6, DIM: 14.9, ERASE: 6.8, CLEAR: 8, LET: 0.1, END: 12, STOP: 5 },
  ...{
    CLS: 19,
    LOCATE: 1.7,
    PSET: 3.05,
    PRESET: 3.05,
    LINE: 4.9,
    GCURSOR: 2,
    GPRINT: 1.1,
    POKE: 5.2,
    CALL: 5.2,
    BEEP: 1,
  },
  ...{ WAIT: 1, RUN: 8, CONT: 4, NEW: 26, LIST: 110, KEY: 22, RANDOMIZE: 8, DEGREE: 1.6, RADIAN: 1.55, GRAD: 2 },
  ...{
    USING: 1.3,
    DELETE: 26,
    RENUM: 25,
    AUTO: 40,
    TRON: 0,
    TROFF: 0,
    DEFDBL: 0.8,
    DEFSNG: 0.7,
    BTEXT$: 29,
    BDATA$: 29,
  },
  ...{ ARUN: 0.25, AUTOGOTO: 0.3 },
};
export const StatementTime = new Map(Object.entries(Times).map(([name, time]) => [T[name], time]));

/** 0〜65535 の値。 */
const word = b => b.expr.integer(0, 65535);
const byte = b => b.expr.integer(0, 255);

// ---- 飛ぶ、繰り返す ----------------------------------------------------------------------------
/** 次が飛び先の形（行番号、*ラベル、"ラベル"）か。 */
const atTarget = b => {
  const code = b.expr.peek();
  return code < 4 || [Mark.Line, Star, Quote].includes(code); // 0〜3 は行の位置に変わった飛び先
};

function goto_(b) {
  b.needMode(1);
  b.jump(b.target());
}
function gosub(b) {
  b.needProgram();
  b.gosub(b.target());
}
function return_(b) {
  b.needProgram();
  while (b.stack.at(-1)?.kind === "for") b.stack.pop();
  const frame = b.stack.pop();
  if (!frame) throw new BasicError(Fault.NoGosub);
  b.traceReturn(frame.pos);
  Object.assign(b, { pos: frame.pos, line: frame.line });
}
function for_(b) {
  const { expr, vars, stack } = b,
    place = expr.variable(true);
  if (place.index >= 0 || place.type !== Type.Single) syntax();
  expr.expect(0x3d);
  vars.set(place, expr.number());
  if (!expr.word(T.TO)) syntax();
  const limit = toSingle(round(expr.number())),
    hasStep = expr.word(T.STEP),
    step = toSingle(hasStep ? expr.number() : fromInt(1));
  if (hasStep) b.cost += ms(0.5);
  // 同じ変数の FOR があれば、そこから上を捨てる（GOSUB の枠まで）
  for (let i = stack.length - 1; i >= 0 && stack[i].kind === "for"; i--)
    if (stack[i].key === place.key) {
      stack.length = i;
      break;
    }
  b.pushFrame({ kind: "for", key: place.key, limit, step });
}
function next(b) {
  const { expr, vars, stack } = b,
    code = expr.peek(),
    place = code >= 0x41 && code <= 0x5a ? expr.variable(true) : null;
  let frame = stack.at(-1);
  while (frame?.kind === "for" && place && frame.key !== place.key) {
    stack.pop();
    frame = stack.at(-1);
  }
  if (frame?.kind !== "for") throw new BasicError(Fault.NoFor);
  const at = { key: frame.key, type: Type.Single, index: -1 };
  vars.set(at, add(vars.get(at), frame.step));
  const order = compare(vars.get(at), frame.limit);
  if (frame.step.neg ? order < 0 : order > 0) {
    stack.pop();
    return;
  }
  b.traceReturn(frame.pos);
  Object.assign(b, { pos: frame.pos, line: frame.line });
  b.jumped = true;
}
function if_(b) {
  b.needMode(1);
  const { expr } = b;
  let away = 0;
  if (expr.byte(b.pos) === Mark.Skip) {
    away = b.pos + expr.byte(b.pos + 1);
    b.pos += 2;
  }
  if (!expr.number().zero) {
    if (!expr.word(T.THEN) && (expr.peek() !== Mark.Keyword || b.atEnd())) syntax(); // 代入と飛び先には THEN が要る
  } else {
    if (!away) {
      b.skipRest();
      return;
    }
    b.pos = away;
    if (!expr.word(T.ELSE)) {
      b.jumped = true;
      return;
    }
    if (expr.byte(b.pos) === Mark.Skip) b.pos += 2;
  }
  if (atTarget(b)) goto_(b);
  b.jumped = true; // 続く文を、そのまま実行する
}
function on(b) {
  b.needProgram();
  const { expr } = b;
  if (expr.word(T.ERROR)) {
    onError(b);
    return;
  }
  const choice = expr.integer(-0x800000, 0x7fffff),
    isGosub = !expr.word(T.GOTO);
  if (isGosub && !expr.word(T.GOSUB)) syntax();
  const skip = () => {
    const code = expr.peek();
    if (code === Mark.Line) b.pos += 3;
    else if (code === Star) {
      b.pos++;
      if (expr.byte(b.pos) === Mark.Label) b.pos += 3;
      b.skipLabel();
    } else expr.logic();
  };
  if (choice < 1 || choice > 255) {
    b.skipStatement();
    return;
  }
  for (let i = 1; i < choice; i++) {
    skip();
    if (!expr.accept(Comma)) {
      b.skipStatement();
      return;
    }
  }
  const at = b.target();
  if (!isGosub) {
    b.jump(at);
    return;
  }
  while (expr.accept(Comma)) skip();
  b.gosub(at);
}
function onError(b) {
  const { expr } = b;
  if (!expr.word(T.GOTO)) syntax();
  if (expr.peek() === Mark.Line && !expr.byte(b.pos + 1) && !expr.byte(b.pos + 2)) {
    b.pos += 3;
    b.handler = 0;
  } else b.handler = b.program.number(b.target());
}
function resume(b) {
  const { resuming, expr, program } = b;
  if (!resuming) throw new BasicError(Fault.NoError);
  const skip = expr.word(T.NEXT);
  if (!skip && !b.atEnd()) {
    const at = b.target();
    b.resuming = null;
    b.jump(at);
    return;
  }
  b.line = program.line(resuming.number);
  b.pos = b.line + resuming.offset;
  b.resuming = null;
  b.running = true;
  if (skip) b.skipStatement();
  b.jumped = !skip;
}
/** ELSE、REM：行の終わりへ。 */
const rest = b => b.skipRest();

// ---- 始める、止める ----------------------------------------------------------------------------
function run(b) {
  b.needDirect();
  if (b.mode !== Mode.Run) throw new BasicError(Fault.Mode);
  const number = b.atEnd() ? 0 : b.program.number(b.target());
  b.prepareRun();
  b.jump(number ? b.program.line(number) : b.program.first);
}
function* end(b) {
  b.needProgram();
  b.m.files.finish();
  b.leaveLine();
  if (b.traceLine) yield* b.showTrace();
  b.finishProgram();
  throw new Finish(!b.step);
}
function stop(b) {
  b.needProgram();
  b.interrupt();
}
function* cont(b) {
  b.needDirect();
  b.needMode(1);
  if (!b.cont) throw new BasicError(Fault.CantContinue);
  const { cont: at } = b;
  Object.assign(b, at, { cont: null, running: true, recall: null, jumped: true });
  b.busy(true);
}
function tron(b) {
  b.trace = true;
}
function troff(b) {
  b.trace = b.skipTrace = false;
}

// ---- プログラムの編集 --------------------------------------------------------------------------
function new_(b) {
  b.needDirect();
  b.needMode(2);
  b.program.clear();
  b.vars.clear();
  b.allDouble = false;
  b.resetRun();
}
function list(b) {
  b.needDirect();
  b.needMode(2);
  const { program, expr } = b;
  let at = program.first;
  if (!b.atEnd()) {
    const code = expr.peek();
    if (code === Star || code === Quote) at = b.target();
    else if (code === Mark.Line) {
      b.pos += 3;
      at = program.find((expr.byte(b.pos - 2) << 8) | expr.byte(b.pos - 1));
    } else {
      const value = expr.logic();
      at = typeof value === "string" ? b.findLabel(Quote, codesOf(value)) : program.find(lineValue(value, expr));
    }
    if (!b.atEnd()) syntax();
    if (program.atEnd(at) && !program.empty) throw new BasicError(Fault.UndefinedLine);
  }
  if (program.empty) return;
  b.view.showDown(at);
  b.mark = false;
}
const lineValue = (value, expr) => toInt(expr.plain(value), -0x800000, 0x7fffff);
/** AUTO と RENUM の値：式。1〜65279。 */
function lineNumberValue(b) {
  const { expr } = b;
  if (b.atEnd() || expr.peek() === Comma) syntax();
  const n = expr.integer(-0x800000, 0x7fffff, Fault.IllegalLine);
  if (n < 1 || n > LastLine) throw new BasicError(Fault.IllegalLine);
  return n;
}
function auto(b) {
  b.needDirect();
  b.needMode(2);
  const { expr } = b;
  if (!b.atEnd()) {
    if (expr.peek() !== Comma) b.autoNumber = lineNumberValue(b);
    if (expr.accept(Comma)) b.autoStep = lineNumberValue(b);
  }
  const at = b.program.find(b.autoNumber);
  b.auto = b.program.atEnd(at) || b.program.number(at) !== b.autoNumber;
  if (!b.auto) b.view.showAt(Math.max(0, b.m.screen.y - 1), at);
}
function renum(b) {
  b.needDirect();
  b.needMode(2);
  const { expr } = b;
  let fresh = 10,
    old = 0,
    step = 10;
  if (!b.atEnd()) {
    if (expr.peek() !== Comma) fresh = lineNumberValue(b);
    if (expr.accept(Comma)) {
      if (expr.peek() !== Comma) old = lineNumberValue(b);
      if (expr.accept(Comma)) step = lineNumberValue(b);
    }
  }
  b.program.renumber(fresh, old, step);
  b.cont = b.data = b.resuming = null; // 行が動いたので、戻る所も消す
  b.stack = [];
}
function delete_(b) {
  b.needDirect();
  b.needMode(2);
  const { expr, program } = b;
  const number = () => {
    const code = expr.peek();
    if (code === Mark.Number) throw new BasicError(Fault.IllegalLine);
    if (![Mark.Line, Star, Quote].includes(code)) syntax();
    return program.number(code === Quote ? b.findLabel(Quote, codesOf(expr.value())) : b.target());
  };
  const separator = () => expr.accept(Comma) || expr.accept(Minus);
  let from = 0,
    to = LastLine;
  if (separator()) to = number();
  else {
    from = to = number();
    if (separator()) to = b.atEnd() ? LastLine : number();
  }
  if (!b.atEnd()) syntax();
  if (from > to) throw new BasicError(Fault.BadLine);
  program.remove(from, to);
  b.cont = b.data = b.resuming = null; // 行が動いたので、戻る所も消す
  b.stack = [];
}

// ---- 変数 --------------------------------------------------------------------------------------
/** FOR の中では使えない文（直接実行では調べない）。 */
function noFor(b) {
  if (b.running && b.stack.some(f => f.kind === "for")) throw new BasicError(Fault.IllegalCall);
}
function dim(b) {
  b.needMode(1);
  noFor(b);
  const { expr, vars } = b;
  do {
    const { key, type } = expr.name();
    expr.expect(0x28);
    const dims = expr.indices();
    if (expr.accept(Star)) byte(b); // 文字列の長さの指定は、実機でも効かない
    vars.dim(key, type, dims);
  } while (expr.accept(Comma));
}
function erase(b) {
  b.needMode(1);
  noFor(b);
  do b.vars.erase(b.expr.name().key);
  while (b.expr.accept(Comma));
}
function clear(b) {
  noFor(b);
  b.vars.clear();
  b.allDouble = false;
  b.data = null;
}
function define(type) {
  return b => {
    const { expr, vars } = b;
    if (b.atEnd()) {
      b.allDouble = type === Type.Double;
      return;
    }
    const letter = () => {
      const code = expr.peek();
      if (code < 0x41 || code > 0x5a) syntax();
      b.pos++;
      return code - 0x41;
    };
    do {
      const first = letter(),
        last = expr.accept(Minus) ? letter() : first;
      if (last < first) syntax();
      vars.types.fill(type, first, last + 1);
    } while (expr.accept(Comma));
  };
}
function restore(b) {
  if (b.atEnd()) {
    b.data = null;
    return;
  }
  const at = b.target();
  b.data = { line: at, pos: at + 3, scan: true };
}

// ---- 画面、音、キー ----------------------------------------------------------------------------
function cls(b) {
  b.m.screen.clear();
}
function locate(b) {
  const { expr, m } = b;
  if (!b.atEnd()) {
    if (expr.peek() !== Comma) m.screen.x = expr.integer(0, 39);
    if (expr.accept(Comma)) m.screen.y = expr.integer(0, 3);
  }
  b.located = 1;
}
function wait(b) {
  b.waitKey = b.atEnd();
  if (!b.waitKey) b.wait = word(b);
}
function* beep(b) {
  const { expr, m } = b;
  let count = word(b),
    pitch = UsualPitch,
    length = UsualLength,
    plain = true;
  if (expr.accept(Comma)) {
    plain = false;
    if (expr.peek() !== Comma) pitch = byte(b);
    if (expr.accept(Comma)) length = word(b);
  }
  yield Math.max(1, Math.round(b.cost));
  b.cost = 0;
  b.interrupts ??= m.i8(Im.IMR);
  const quiet = () => m.wi8(Im.SCR, m.i8(Im.SCR) & ~ToneMask),
    half = 135 + 6 * pitch;
  /** ON/BRK が押されたか（割り込みを止めているので、キーの行を直に見る）。 */
  const broken = () => (m.heap[m.keysAt + 11] & 2) !== 0;
  m.wi8(Im.IMR, 0xa0);
  try {
    for (; count > 0; count--) {
      if (plain) {
        m.wi8(Im.SCR, (m.i8(Im.SCR) & ~ToneMask) | ToneBits);
        for (let left = ToneCycles; left > 0 && !broken(); left -= 4096) yield Math.min(left, 4096);
      } else
        for (let i = 0; i < length * 2 && !broken(); i++) {
          m.wi8(Im.SCR, m.i8(Im.SCR) ^ ToneLevel);
          yield half;
        }
      quiet();
      if (count > 1) for (let left = ToneCycles; left > 0 && !broken(); left -= 4096) yield Math.min(left, 4096);
      if (broken()) {
        m.keys.broken = true;
        break;
      }
    }
  } finally {
    quiet();
    m.wi8(Im.IMR, b.interrupts);
    b.interrupts = null;
  }
}
function key(b) {
  const { expr, m } = b,
    n = expr.integer(0, 255);
  expr.expect(Comma);
  const text = expr.string();
  if (n > 10) throw new BasicError(Fault.IllegalCall);
  if (n === 0) {
    m.keys.events = [];
    m.keys.type(codesOf(text));
    return;
  }
  // FFh は区画の中で語の区切りなので、入れると次の語がずれる
  if (text.length > MostKeyText || text.includes("\xff")) throw new BasicError(Fault.IllegalCall);
  const words = b.keyWords;
  if (!words) throw new BasicError(Fault.OutOfMemory);
  words[n - 1] = text;
  if (!m.blocks.replace(FunctionBlock, keyBody(words))) throw new BasicError(Fault.OutOfMemory);
}
const angle = unit => b => b.setAngle(unit);

// ---- 機械語とメモリ ----------------------------------------------------------------------------
function poke(b) {
  const { expr, m } = b;
  let at = expr.address();
  if (expr.peek() !== Comma) syntax();
  while (expr.accept(Comma)) {
    const value = byte(b);
    if (at < 0x10000) m.portWrite(at, value);
    else m.w8(at, value);
    at++;
    b.cost += ms(0.9);
  }
}
function* call(b) {
  yield* b.call(b.expr.address());
}
/** BTEXT$ = "S1:名前"、BDATA$ = "S1:名前"：使うプログラムか変数の区画を変える。 */
const useBlock = which => b => {
  b.expr.expect(0x3d);
  const { m } = b,
    found = /^S1:([^.]{1,8})(?:\.(.{0,3}))?$/i.exec(b.expr.string());
  if (!found) throw new BasicError(Fault.BadDrive);
  const name = upper(found[1].padEnd(8) + (found[2] ?? "").padEnd(3)),
    old = which === "text" ? m.blocks.textName : m.blocks.dataName;
  if (!m.blocks.change(which, name)) throw new BasicError(Fault.OutOfMemory);
  if (which === "data" && name !== old) b.vars.reset();
  if (which === "text" && name !== old) {
    b.resetRun();
    if (b.running) throw new Finish();
  }
};

/** キーワードの番号 → 文の働き。 */
export const Statements = new Map(
  Object.entries({
    PRINT: print,
    PAUSE: pause,
    USING: printUsing,
    INPUT: input,
    READ: read,
    LET: b => {
      b.needMode(1);
      b.assign();
    },
    GOTO: goto_,
    GOSUB: gosub,
    RETURN: return_,
    FOR: for_,
    NEXT: next,
    IF: if_,
    ELSE: rest,
    REM: rest,
    DATA: b => b.skipStatement(),
    ON: on,
    RESUME: resume,
    RUN: run,
    END: end,
    STOP: stop,
    CONT: cont,
    TRON: tron,
    TROFF: troff,
    NEW: new_,
    LIST: list,
    AUTO: auto,
    RENUM: renum,
    DELETE: delete_,
    DIM: dim,
    ERASE: erase,
    CLEAR: clear,
    DEFDBL: define(Type.Double),
    DEFSNG: define(Type.Single),
    RESTORE: restore,
    RANDOMIZE: b => b.expr.randomize(),
    CLS: cls,
    LOCATE: locate,
    WAIT: wait,
    BEEP: beep,
    KEY: key,
    DEGREE: angle(0x99),
    RADIAN: angle(0x98),
    GRAD: angle(0x9a),
    PSET: b => pset(b, 0),
    PRESET: b => pset(b, 1),
    LINE: line,
    GCURSOR: gcursor,
    GPRINT: gprint,
    // 本体だけでは何も描かない
    CIRCLE: b => b.skipStatement(),
    PAINT: b => b.skipStatement(),
    POKE: poke,
    CALL: call,
    BTEXT$: useBlock("text"),
    BDATA$: useBlock("data"),
    // 電源を入れたときに始めるプログラムの印。実行しても何もしない
    ARUN: b => b.skipStatement(),
    AUTOGOTO: b => b.skipStatement(),
    BASIC: () => {},
    SAVE: files.save,
    LOAD: files.load,
    MERGE: files.merge,
    CHAIN: files.chain,
    OPEN: files.open,
    CLOSE: files.close,
    KILL: files.kill,
    NAME: files.rename,
    COPY: files.copy,
    SET: files.protect,
    FILES: files.list,
    INIT: files.init,
  }).map(([name, work]) => [T[name], work]),
);
