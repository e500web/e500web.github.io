// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の、画面への出力と入力の文：PRINT、PAUSE、USING、INPUT、READ。
import { textOf } from "./bytes.js";
import { BasicError, Fault, syntax } from "./errors.js";
import { NeedKeys, readNumber } from "./expr.js";
import { ms } from "./cpu.js";
import { zero } from "./num.js";
import { FieldText, formatNumber, parseFormat, plainText, shortText, showsMinus } from "./print.js";
import { Columns } from "./screen.js";
import { T, elements, tokenize } from "./tokenizer.js";
import { Type } from "./vars.js";

const Comma = 0x2c,
  Semicolon = 0x3b,
  Sharp = 0x23,
  Quote = 0x22;
/** 「,」で区切る欄の桁数。 */
const FieldWidth = 13;
/**
 * 時間（ミリ秒）：文字 1 つ（初めの文字は短い）、2 つ目からの項目、数を文字にする、USING の書式に入れる、改行、
 * 画面を送る。
 */
const CharTime = 1.74,
  FirstLess = 1.2,
  ItemTime = 2.2,
  NumberTime = 1.6,
  FormatTime = 2,
  NewlineTime = 1.9,
  ScrollTime = 6.7;
/** PAUSE の待ち（WAIT の数）。 */
const PauseTime = 50;

/** 式を 1 つ計算する。INPUT$ があれば、キーを読んでから計算し直す。 */
function* value(b) {
  const { pos, typedAt } = b;
  for (;;)
    try {
      return b.expr.logic();
    } catch (error) {
      if (!(error instanceof NeedKeys)) throw error;
      b.pos = pos;
      b.typedAt = typedAt;
      b.typed.push(yield* b.readKeys(error.count));
    }
}

/** 文字を出し、その時間を数える。 */
function put(b, text) {
  const { screen } = b.m,
    before = screen.shift;
  for (let i = 0; i < text.length; i++) screen.write(text.charCodeAt(i)); // 制御コードも働く
  b.cost += ms(Math.max(0, text.length * CharTime - FirstLess) + (screen.shift === before ? 0 : ScrollTime));
}
const newline = b => {
  const { screen } = b.m,
    before = screen.shift;
  screen.newline();
  b.cost += ms(screen.shift === before ? NewlineTime : NewlineTime + ScrollTime);
};

/** USING "書式" → {number, text}。式が空なら null。 */
function readFormat(b) {
  const format = b.expr.string();
  return format ? parseFormat(format) : null;
}
/** USING の文：書式の、最後の数の欄と文字の欄を覚える。 */
export function printUsing(b) {
  const fields = b.atEnd() ? null : readFormat(b);
  if (!fields) {
    b.using = { number: null, text: null };
    return;
  }
  if (fields.some(f => f.lead || f.tail)) throw new BasicError(Fault.Using); // 文字が混ざるのは PRINT USING だけ
  const number = fields.findLast(f => !f.width),
    text = fields.findLast(f => f.width);
  b.using = { number: number ?? b.using.number, text: text ?? b.using.text };
}

/** PRINT。 */
export function* print(b) {
  if (b.expr.peek() === Sharp) {
    b.pos++;
    b.m.files.print(b);
    return;
  }
  yield* items(b);
  yield* b.afterOutput();
}
/** PAUSE：PRINT と同じに出して、約 0.85 秒待つ。 */
export function* pause(b) {
  yield* items(b);
  yield* b.pause(PauseTime);
}
/** PRINT の項目を出す。 */
function* items(b) {
  const { expr, m } = b,
    { screen } = m;
  let first = screen.x === 0 && b.located !== 1,
    afterComma = b.located === 2,
    separated = false,
    format = null, // PRINT の中の USING の欄の並び
    field = 0;
  b.located = 0;
  if (b.atEnd()) {
    newline(b);
    b.cost -= ms(NewlineTime);
    return;
  }
  while (!b.atEnd()) {
    if (!format && expr.word(T.USING)) {
      const text = yield* value(b); // INPUT$ でもキーを待てるように
      if (typeof text !== "string") throw new BasicError(Fault.Type);
      format = parseFormat(text);
      expr.expect(Semicolon);
      b.cost += ms(FormatTime);
      if (b.atEnd()) {
        put(b, format[0].lead);
        newline(b);
        return;
      }
    }
    if (separated) b.cost += ms(ItemTime);
    separated = false;
    const place = format?.[field++ % format.length];
    if (place) put(b, place.lead);
    const v = yield* value(b),
      after = expr.peek(),
      isText = typeof v === "string",
      more = after === Comma || after === Semicolon,
      inField = after === Comma ? afterComma || first : after !== Semicolon && afterComma;
    if (!isText) {
      b.answer = expr.plain(v);
      b.cost += ms(NumberTime);
    }
    let shape = isText ? b.using.text : b.using.number;
    if (place) {
      shape = place;
      if (!!shape.width !== isText) throw new BasicError(Fault.Type);
    }
    if (isText) {
      let text = shape ? v.slice(0, shape.width).padEnd(shape.width) : v;
      if (inField && !format) text = text.slice(0, FieldText);
      put(b, text);
    } else {
      let text = shape ? formatNumber(v, shape) : (showsMinus(v) ? "-" : "") + plainText(v);
      if (format) put(b, text);
      else if (first && !afterComma && !more) put(b, text.padStart(Columns - screen.x));
      else if (inField) {
        if (v.double && !v.hex) put(b, text.padStart(Columns - (screen.x % Columns)));
        else {
          text = shape ? text.slice(0, FieldText) : (showsMinus(v) ? "-" : "") + shortText(v);
          put(b, text.padStart(FieldWidth - (screen.x % FieldWidth)));
        }
      } else put(b, shape ? text : (showsMinus(v) ? "" : " ") + text + " ");
    }
    if (place) put(b, place.tail);
    first = afterComma = false;
    if (after === Semicolon || (after === Comma && format)) {
      b.pos++;
      separated = true;
    } else if (after === Comma) {
      b.pos++;
      separated = afterComma = true;
      // 13 桁ごとの欄へ。欄は 1 行に 3 つ
      if (screen.x < Columns) put(b, " ".repeat((FieldWidth - (screen.x % FieldWidth)) % FieldWidth));
      if (screen.x >= Columns - 1) newline(b);
      if (b.atEnd()) b.located = 2;
    } else if (!b.atEnd()) syntax();
  }
  if (!separated) newline(b);
}

// ---- INPUT -------------------------------------------------------------------------------------
/** INPUT ["文字列";|,]変数[,…]。 */
export function* input(b) {
  const { expr, editor, m } = b,
    { screen } = m;
  if (expr.peek() === Sharp) {
    b.pos++;
    b.m.files.input(b);
    return;
  }
  b.needProgram();
  do {
    let prompt = "",
      wait = true;
    if (expr.peek() === Quote) {
      prompt = expr.string();
      wait = !expr.accept(Semicolon);
      if (wait) expr.expect(Comma);
    }
    let phase = "mark";
    editor.question = !prompt || wait;
    if (prompt) {
      put(b, prompt);
      editor.end = editor.here;
      editor.start = Math.max(0, editor.end - prompt.length);
      if (!wait) phase = "open";
    } else {
      screen.print("?");
      screen.x = screen.x - 1;
      editor.start = editor.here;
      editor.end = editor.start + 1;
    }
    yield Math.max(1, Math.round(b.cost));
    b.cost = 0;
    const got = yield* editor.read("input", phase);
    if (got.text === undefined) {
      b.pos = b.stmt;
      m.keys.takeBreak();
      b.interrupt();
    }
    const place = expr.variable(true);
    if (got.text)
      b.vars.set(place, place.type === Type.String ? got.text.split('"')[0] : yield* typedNumber(b, got.text));
  } while (expr.accept(Comma));
}
/** INPUT で打った数：式として計算する。INPUT$ があれば、キーを読んでから計算し直す。 */
function* typedNumber(b, text) {
  if (!tokenize(text, false).body.some(c => c !== 0x20)) return zero();
  const { typedAt } = b;
  for (;;)
    try {
      return b.expr.plain(b.expr.evaluateText(text));
    } catch (error) {
      if (!(error instanceof NeedKeys)) throw error;
      b.typedAt = typedAt;
      b.typed.push(yield* b.readKeys(error.count));
    }
}

// ---- READ --------------------------------------------------------------------------------------
/** READ 変数[,…]。 */
export function read(b) {
  const { expr, vars } = b;
  do {
    const place = expr.variable(true),
      item = dataItem(b, place.type === Type.String);
    vars.set(place, item);
  } while (expr.accept(Comma));
}
/** 次の DATA の値。 */
function dataItem(b, isText) {
  const { program, m } = b;
  b.data ??= { line: program.first, pos: program.first + 3, scan: true };
  const { data } = b;
  if (data.scan) findData(b);
  const end = program.next(data.line) - 1;
  let text = textOf(m.read(data.pos, end - data.pos)),
    used,
    item;
  const blank = /^ */.exec(text)[0].length;
  data.pos += blank;
  text = text.slice(blank);
  if (!isText) {
    const { num, end: at } = readNumber(text);
    item = num;
    used = at;
  } else if (text[0] === '"') {
    const close = text.indexOf('"', 1);
    item = text.slice(1, close < 0 ? text.length : close);
    used = close < 0 ? text.length : close + 1;
  } else {
    [item] = /^[^,:]*/.exec(text);
    used = item.length;
    item = item.trimEnd();
  }
  used += /^ */.exec(text.slice(used))[0].length;
  const after = text[used];
  if (after !== undefined && after !== "," && after !== ":") {
    const error = new BasicError(Fault.Syntax);
    error.line = data.line; // 余りがあれば、DATA の行のエラーになる（RESUME は READ に戻る）
    throw error;
  }
  data.pos += used + (after === "," ? 1 : 0);
  data.scan = after !== ",";
  return item;
}
/** data の位置から後ろの DATA を探す。 */
function findData(b) {
  const { program, m, data } = b;
  let { line, pos } = data;
  while (!program.atEnd(line)) {
    const start = line + 3,
      body = m.read(start, program.next(line) - 1 - start);
    for (const { at, size, token } of elements(body, pos - start))
      if (token === T.DATA) {
        Object.assign(data, { line, pos: start + at + size, scan: false });
        return;
      }
    line = program.next(line);
    pos = line + 3;
  }
  throw new BasicError(Fault.OutOfData);
}
