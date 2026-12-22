// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の、ファイルの文：SAVE、LOAD、MERGE、CHAIN、OPEN、CLOSE、KILL、NAME、COPY、SET、FILES、INIT。
import { codesOf, le3, read3, textOf } from "./bytes.js";
import { readLine } from "./editor.js";
import { BasicError, Fault, Finish, syntax } from "./errors.js";
import { CanRead, CanWrite, Code as FcsCode, EndMark, FileFault, ProtectBit, matches } from "./files.js";
import { Mode, ms } from "./cpu.js";
import { Mark, T } from "./tokenizer.js";

const Comma = 0x2c,
  Star = 0x2a,
  LetterM = 0x4d;
/** 機械語のファイルの見出し：長さ、始まりの印、実行の番地がない印。 */
const HeadSize = 16,
  Machine = [0xff, 0, 6, 1, 0x10],
  NoStart = 0xffffff;
/** 中間コードのプログラムの中の、合言葉の場所と、最初の行の場所。 */
const PasswordAt = 10,
  LinesAt = 0x13;
/** 文字のプログラムの、1 行の長さの上限。 */
const MostLine = 254;
/** 読み書きの時間（ミリ秒）：始めと、1 バイト。 */
const StartTime = 30,
  ByteTime = 0.01;
/** FILES の矢印の字形と、桁。 */
const Arrow = [0x00, 0x7f, 0x3e, 0x1c, 0x08, 0x00],
  Blank = [0, 0, 0, 0, 0, 0],
  ArrowColumn = 5;
const Everything = "???????????";

/** FileFault を BASIC のエラーに変えて、ファイルの働きを動かす。 */
function work(b, action) {
  const { files } = b.m;
  files.activity++;
  files.failed = true;
  const result = files.guard(action);
  files.failed = false;
  return result;
}
/** 名前の式を読む。 */
function readName(b, options) {
  const value = b.expr.logic();
  if (typeof value !== "string" || !value) throw new BasicError(Fault.BadFileName);
  return b.m.files.parse(value, options);
}
const expectWord = (b, token) => {
  if (!b.expr.word(token)) syntax();
};
const expectEnd = b => {
  if (!b.atEnd()) syntax();
};
/** 次が文字 M か（SAVE M、LOAD M）。 */
function takeM(b) {
  if (b.expr.peek() !== LetterM) return false;
  b.pos++;
  return true;
}
/** 今のプログラムか変数の区画には書けない。 */
function notCurrent(b, { drive, name }) {
  const { blocks } = b.m;
  if (drive === "S1:" && (name === blocks.textName || name === blocks.dataName))
    throw new BasicError(Fault.BadFileName);
}
/** 開いて、すべて読み、閉じる。 @returns {{bytes: Uint8Array, attribute: number}} */
function readAll(b, { drive, name }) {
  const { files } = b.m;
  return work(b, () => {
    const file = files.openFile(drive, name, CanRead),
      bytes = files.read(file, file.data.length);
    files.close(file);
    b.cost += ms(StartTime + bytes.length * ByteTime);
    return { bytes, attribute: file.attribute };
  });
}
/** 作って、書き、閉じる。how："save" なら、X: に SAVE したことを知らせる。 */
function writeAll(b, { drive, name }, bytes, how) {
  const { files } = b.m;
  work(b, () => {
    // 作ると前の中身が消えるので、入らないとわかっているなら作らない
    if (bytes.length > files.drive(drive).limit(name)) throw new FileFault(FcsCode.Full);
    const file = files.openFile(drive, name, CanRead | CanWrite, true);
    try {
      files.write(file, bytes);
    } finally {
      files.close(file, how);
    }
    b.cost += ms(StartTime + bytes.length * ByteTime);
  });
}

// ---- プログラム --------------------------------------------------------------------------------
/** 今のプログラムの、文字の形。 */
function programText(b) {
  const { program } = b;
  return [...program.lines()].map(at => `${program.text(at).replace(":", " ")}\r\n`).join("");
}
/** SAVE "名前"[,A|,B]、SAVE M。 */
export function save(b) {
  if (takeM(b)) {
    saveMachine(b);
    return;
  }
  const name = readName(b, { basic: true }),
    { expr, program } = b;
  let asText = false;
  if (expr.accept(Comma)) {
    const kind = expr.peek();
    b.pos++;
    if (kind !== 0x41 && kind !== 0x42) syntax();
    asText = kind === 0x41;
  }
  // 後ろに余分な字があっても、保存してから Syntax error
  program.restore();
  if (program.empty) return;
  notCurrent(b, name);
  const bytes = asText ? codesOf(programText(b)) : program.bytes();
  if (asText && name.drive !== "X:") bytes.push(EndMark);
  writeAll(b, name, bytes, "save");
}
/** 「,番地」。 */
function commaAddress(b) {
  b.expr.expect(Comma);
  return b.expr.integer(0, 0xfffff);
}
/** SAVE M "名前",始め,終わり[,実行]。 */
function saveMachine(b) {
  const { m } = b,
    name = readName(b, {}),
    start = commaAddress(b),
    end = commaAddress(b),
    run = b.expr.peek() === Comma ? commaAddress(b) : NoStart;
  expectEnd(b);
  if (end < start) throw new BasicError(Fault.OutOfRange);
  notCurrent(b, name);
  const size = end - start + 1,
    head = [...Machine, ...le3(size), ...le3(start), ...le3(run), 0, 0x0f];
  writeAll(b, name, [...head, ...m.read(start, size)], "save");
}

/** 中間コードのプログラムの形を確かめる（行が終わりの FFh までつながっているか）。 */
function soundProgram(bytes) {
  let at = LinesAt;
  while (at < bytes.length && bytes[at] !== 0xff) {
    const next = at + 3 + bytes[at + 2];
    if (bytes[at + 2] < 1 || bytes[next - 1] !== Mark.End) return 0;
    at = next;
  }
  return at < bytes.length ? at + 1 : 0;
}
/** ファイルの中身が、中間コードのプログラムか（文字なら false）。 @throws {BasicError} 機械語など。 */
function isTokenized(bytes) {
  if (bytes[0] !== 0xff) return false;
  if (bytes[2] & 0xf7) throw new BasicError(Fault.Io);
  return true;
}
/** 今のプログラムを、読んだもので置き換える。 */
function replaceProgram(b, bytes) {
  b.forgetPlaces();
  if (!isTokenized(bytes)) {
    b.program.clear();
    addText(b, bytes);
    return;
  }
  const size = soundProgram(bytes);
  if (!size) {
    b.program.clear();
    throw new BasicError(Fault.Io);
  }
  const body = bytes.slice(0, size);
  body.fill(0, PasswordAt, PasswordAt + 8);
  b.program.write(body);
  b.program.restore();
}
/** 文字のプログラムの行を、今のプログラムに入れる。 */
function addText(b, bytes) {
  const { program } = b,
    lines = new Map([...program.lines()].map(at => [program.number(at), [...program.body(at)]])),
    end = bytes.indexOf(EndMark),
    texts = textOf(end < 0 ? bytes : bytes.slice(0, end)).split(/\r\n?|\n/);
  let fault = 0;
  for (const text of texts) {
    if (!text) continue;
    if (text.length > MostLine) fault = Fault.LineBuffer;
    else {
      const { number, body, error } = readLine(text, true);
      if (error) fault = error;
      else if (number === null || number === undefined) fault = Fault.UndefinedLine;
      else if (body.length) lines.set(number, body);
      else if (!lines.delete(number)) fault = Fault.UndefinedLine;
      b.cost += ms(2);
    }
    if (fault) break;
  }
  const out = [];
  for (const [number, body] of [...lines].sort(([a], [c]) => a - c))
    out.push(number >> 8, number & 0xff, body.length + 1, ...body, Mark.End);
  program.writeLines(out);
  if (fault) throw new BasicError(fault);
}
/** 名前のプログラムを読み込む。 */
function loadProgram(b, name) {
  b.using = { number: null, text: null };
  b.m.files.finish();
  replaceProgram(b, readAll(b, name).bytes);
}
/** 読み込んだプログラムを始める（PRO モードでは始めない）。 */
function startProgram(b) {
  if (b.mode !== Mode.Run) throw new Finish();
  b.prepareRun();
  b.jump(b.program.first);
}
/** LOAD "名前"[,R]、LOAD M、LOAD?。 */
export function load(b) {
  const { expr } = b;
  if (takeM(b)) return loadMachine(b);
  if (expr.accept(0x3f)) {
    verify(b);
    return undefined;
  }
  b.needDirect();
  const name = readName(b, { basic: true });
  if (expr.accept(Comma)) {
    if (!expr.accept(0x52)) syntax();
    loadProgram(b, name);
    startProgram(b);
    return undefined;
  }
  expectEnd(b);
  loadProgram(b, name);
  return undefined;
}
/** LOAD? "名前"：今のプログラムと比べる。 */
function verify(b) {
  b.needDirect();
  const name = readName(b, { basic: true });
  expectEnd(b);
  const { bytes } = readAll(b, name);
  b.program.restore();
  const end = bytes.indexOf(EndMark),
    same = isTokenized(bytes)
      ? textOf(bytes) === textOf(b.program.bytes())
      : textOf(end < 0 ? bytes : bytes.slice(0, end)) === programText(b);
  if (!same) throw new BasicError(Fault.Verify);
}
/** LOAD M "名前"[,番地]：番地を書かず、実行の番地があれば、読んだ後に実行する。 */
function* loadMachine(b) {
  const { m } = b,
    name = readName(b, {}),
    to = b.expr.peek() === Comma ? commaAddress(b) : null;
  expectEnd(b);
  const { bytes } = readAll(b, name);
  if (bytes.length < HeadSize || bytes[0] !== 0xff || bytes[2] !== 6) throw new BasicError(Fault.Io);
  const size = read3(bytes, 5),
    run = read3(bytes, 11),
    body = bytes.slice(HeadSize, HeadSize + size);
  m.store(to ?? read3(bytes, 8), body);
  if (body.length < size) throw new BasicError(Fault.Io);
  if (to !== null || run >> 16 === 0xff) return;
  try {
    yield* b.call(run);
  } catch (error) {
    if (!(error instanceof BasicError)) throw error; // C = 1 で戻っても、エラーにしない
  }
}
/** MERGE "名前"：文字のプログラムを足す。 */
export function merge(b) {
  const name = readName(b, { basic: true });
  expectEnd(b);
  b.using = { number: null, text: null };
  const { bytes } = readAll(b, name);
  if (isTokenized(bytes)) throw new BasicError(Fault.BadLine);
  b.needDirect();
  b.forgetPlaces();
  b.program.restore();
  addText(b, bytes);
}
/** CHAIN "名前"[,行番号]：変数と開いたファイルは残す。 */
export function chain(b) {
  b.needProgram();
  const { expr, m, program } = b,
    name = readName(b, { basic: true });
  let label = null,
    number = 0;
  if (expr.accept(Comma)) {
    const code = expr.peek();
    if (code === Star) {
      b.pos++;
      if (expr.byte(b.pos) === Mark.Label) b.pos += 3;
      const start = b.pos;
      b.skipLabel();
      label = [...m.read(start, b.pos - start)];
    } else if (code === Mark.Line) {
      number = (expr.byte(b.pos + 1) << 8) | expr.byte(b.pos + 2);
      b.pos += 3;
    } else number = expr.integer(-0x800000, 0x7fffff);
  }
  expectEnd(b);
  const { bytes } = readAll(b, name);
  b.line = 0; // 今の行がなくなる
  replaceProgram(b, bytes);
  if (number < 0 || number > 65535) throw new BasicError(Fault.UndefinedLine);
  b.jump(label ? b.findLabel(Star, label) : number ? program.line(number) : program.first);
}

// ---- 番号で開くファイル ------------------------------------------------------------------------
/** OPEN "名前" FOR INPUT|OUTPUT|APPEND AS [#]番号。 */
export function open(b) {
  if (b.atEnd()) return;
  const { expr, m } = b,
    { files } = m,
    name = readName(b, {});
  expectWord(b, T.FOR);
  const how = expr.word(T.INPUT) ? 1 : expr.word(T.OUTPUT) ? 2 : expr.word(T.APPEND) ? 3 : syntax();
  expectWord(b, T.AS);
  expr.accept(0x23);
  const number = expr.integer(0, 255);
  if (!number) syntax();
  expectEnd(b);
  if (files.open.some(f => f.number === number)) throw new BasicError(Fault.AlreadyOpen);
  if (how > 1) notCurrent(b, name);
  work(b, () => {
    const access = how === 1 ? CanRead : CanRead | CanWrite,
      missing = how === 3 && name.drive === "X:" && !files.drive("X:").read(name.name),
      file = files.openFile(name.drive, name.name, access, how === 2 || missing, { number, how });
    // 追加：最後が終わりの印なら、その上から書く
    if (how === 3) file.pos = file.data.length - (file.data.at(-1) === EndMark ? 1 : 0);
  });
  b.cost += ms(StartTime);
}
/** CLOSE [[#]番号[,…]]。 */
export function close(b) {
  const { expr, m } = b;
  b.cost += ms(10);
  if (b.atEnd()) {
    m.files.finish();
    return;
  }
  do {
    expr.accept(0x23);
    const file = m.files.numbered(expr.integer(0, 255));
    work(b, () => m.files.closeNumbered(file));
  } while (expr.accept(Comma));
}

// ---- 名前で扱うもの ----------------------------------------------------------------------------
/** 今のプログラムか変数の区画がなくなったら、画面を消して RUN モードに戻す。 */
function afterRemove(b, text, data) {
  const { blocks, screen } = b.m;
  if (blocks.textName === text && blocks.dataName === data && blocks.find(text) && blocks.find(data)) return;
  b.setMode(Mode.Run);
  screen.clear();
}
function removeFiles(b, { drive, name }) {
  const { files, blocks } = b.m,
    { textName, dataName } = blocks,
    current = drive === "S1:" && (matches(name, textName) || matches(name, dataName));
  try {
    work(b, () => files.remove(drive, name));
  } finally {
    if (current) {
      b.resetRun();
      b.vars.reset();
      afterRemove(b, "", "");
    }
  }
}
/** KILL "名前"。 */
export function kill(b) {
  b.needDirect();
  const name = readName(b, { wild: true });
  expectEnd(b);
  removeFiles(b, name);
}
/** NAME "古い" AS "新しい"。 */
export function rename(b) {
  b.needDirect();
  const old = readName(b, {});
  expectWord(b, T.AS);
  const fresh = readName(b, {});
  expectEnd(b);
  if (old.drive !== fresh.drive || old.name === fresh.name) throw new BasicError(Fault.Name);
  work(b, () => b.m.files.rename(old.drive, old.name, fresh.name));
}
/** SET "名前","P"|" "。 */
export function protect(b) {
  b.needDirect();
  const { drive: letter, name: pattern } = readName(b, { wild: true });
  b.expr.expect(Comma);
  const mark = b.expr.logic();
  if (mark !== "P" && mark !== " ") syntax();
  expectEnd(b);
  work(b, () => {
    const drive = b.m.files.drive(letter),
      found = drive.files().filter(f => matches(pattern, f.name));
    if (!found.length) throw new FileFault(FcsCode.NotFound);
    // E: の開いたままのファイルに保護をかけると、閉じるときに書けない（X: は、純正と同じく開いたままでもかけられる）
    if (letter === "E:" && found.some(f => b.m.files.inUse(letter, f.name))) throw new FileFault(FcsCode.InUse);
    for (const { name, attribute } of found)
      drive.setAttribute(name, mark === "P" ? attribute | ProtectBit : attribute & ~ProtectBit);
  });
}
/** COPY "元" TO "先"。 */
export function copy(b) {
  b.needDirect();
  const from = readName(b, { wild: true });
  expectWord(b, T.TO);
  const to = readName(b, { wild: true }),
    { files } = b.m;
  expectEnd(b);
  files.finish();
  if (!from.name.trim()) from.name = Everything;
  if (!to.name.trim()) to.name = Everything;
  const many = from.name.includes("?"),
    names = many
      ? work(b, () => {
          const found = files
            .drive(from.drive)
            .files()
            .filter(f => matches(from.name, f.name));
          if (!found.length) throw new FileFault(FcsCode.NotFound);
          return found.map(f => f.name);
        })
      : [from.name];
  for (const name of names)
    copyOne(
      b,
      { drive: from.drive, name },
      { drive: to.drive, name: [...to.name].map((c, i) => (c === "?" ? name[i] : c)).join("") },
    );
}
function copyOne(b, from, to) {
  const { files, blocks } = b.m,
    { bytes, attribute } = readAll(b, from);
  if (from.drive === to.drive && from.name === to.name) throw new BasicError(Fault.BadFileName);
  if (to.drive === "S1:" && to.name === blocks.dataName) throw new BasicError(Fault.BadFileName);
  if (to.drive === "S1:" && to.name === blocks.textName) {
    if (isTokenized(bytes) && soundProgram(bytes)) replaceProgram(b, bytes);
    else b.program.clear();
    return;
  }
  writeAll(b, to, bytes);
  if (attribute & ProtectBit && to.drive !== "S1:")
    work(b, () => files.drive(to.drive).setAttribute(to.name, attribute));
}

/** INIT "E:8K" など。 */
export function* init(b) {
  b.needDirect();
  if (b.atEnd()) syntax();
  const value = b.expr.logic(),
    { m } = b,
    { files } = m;
  if (typeof value !== "string") syntax();
  expectEnd(b);
  const size = files.takeDrive(value),
    letter = files.usualDrive;
  if (size === null || size.length > 8) syntax();
  if (letter === "X:") {
    if (size) syntax();
    const drive = files.guard(() => files.drive(letter));
    if (!(yield* sure(b))) return;
    files.finish();
    work(b, () => {
      for (const { name } of drive.files()) drive.remove(name);
    });
    return;
  }
  if (letter === "S1:") syntax();
  if (letter !== "E:") files.guard(() => files.drive(letter));
  const found = /^(\d+)K$/i.exec(size),
    now = files.ram.kb,
    kb = size ? Number(found?.[1] ?? 1) : now;
  if (kb === 1 || (!size && !now)) syntax();
  if (now && !(yield* sure(b))) return;
  if (files.open.some(f => f.drive === "E:")) throw new BasicError(Fault.AlreadyOpen);
  if (kb > 63 || !files.ram.format(kb)) throw new BasicError(Fault.OutOfMemory);
}
/** 「OK?」を出して、Y か N を待つ。ほかのキーは N と同じで、プロンプトで打ったことにする。 */
function* sure(b) {
  const { screen, keys } = b.m;
  screen.print("\xbc\xae\xb7\xb6 OK? (Y/N)");
  yield ms(5);
  b.busy(true);
  const key = yield* keys.get(),
    letter = String.fromCharCode(key.a).toUpperCase();
  if (key.a === 3) throw new BasicError(0);
  if (letter !== "Y" && letter !== "N") keys.unget(key);
  screen.newline();
  return letter === "Y";
}

// ---- FILES -------------------------------------------------------------------------------------
/** FILES ["名前"]：4 つずつ出して、↑ ↓ で選ぶ。ENTER 次、K 消す、L 読み込む、C・CE 画面を消して終わる。 */
export function* list(b) {
  b.needDirect();
  const { m } = b,
    { screen, keys, files } = m,
    { drive: letter, name } = b.atEnd() ? files.parse("", { wild: true }) : readName(b, { wild: true });
  expectEnd(b);
  const pattern = name.trim() ? name : Everything,
    sizes = letter !== "X:";
  const look = () => files.guard(() => files.drive(letter).files()).filter(f => matches(pattern, f.name));
  let all = look(),
    top = 0,
    row = 0;
  const shown = () => all.slice(top, top + 4);
  const draw = () => {
    screen.clear();
    shown().forEach((f, i) => {
      screen.move(0, i);
      const size = sizes ? String(f.size).padStart(9) : "",
        mark = sizes ? (f.attribute & ProtectBit ? " P" : "  ") : "";
      let text = `${" ".repeat(7)}${f.name.slice(0, 8)}.${f.name.slice(8)}${(mark + size).padEnd(11)}`;
      if (i === 0) text += `   ${letter}`;
      screen.print(text);
    });
  };
  const arrow = glyph => screen.drawGlyph(ArrowColumn, row, glyph);
  const ask = function* (letterAsked) {
    screen.move(0, row);
    screen.print(`OK?  ${letterAsked}`);
    const key = yield* keys.get(),
      yes = key.a === 13 || String.fromCharCode(key.a).toUpperCase() === "Y";
    if (!yes) {
      screen.move(0, row);
      screen.print("      ");
    }
    return yes;
  };
  const leave = () => screen.move(0, shown().length);
  if (!all.length) return;
  draw();
  b.busy(true);
  for (;;) {
    arrow(Arrow);
    yield ms(20);
    const { a, b: pair } = yield* keys.get(),
      key = a ? String.fromCharCode(a).toUpperCase() : "",
      code = a || pair,
      count = shown().length,
      more = top + 4 < all.length;
    if (code === 0x1f || (key === "\r" && (row + 1 < count || more))) {
      if (row + 1 < count) {
        arrow(Blank);
        row++;
      } else if (more) {
        top += 4;
        row = 0;
        draw();
      }
    } else if (code === 0x1e) {
      if (row) {
        arrow(Blank);
        row--;
      } else if (top) {
        top -= 4;
        row = 3;
        draw();
      }
    } else if (!a && pair === 0x3f) {
      if (more) {
        top += 4;
        row = 0;
        draw();
      } else {
        arrow(Blank);
        row = count - 1;
      }
    } else if (!a && pair === 0x3e) {
      arrow(Blank);
      if (top) {
        top -= 4;
        draw();
      }
      row = 0;
    } else if (key === "\r") {
      leave();
      return;
    } else if (a === 3) {
      keys.takeBreak();
      leave();
      throw new Finish();
    } else if (a === 12) {
      screen.clear();
      return;
    } else if (key === "K") {
      if (!(yield* ask("K"))) continue;
      removeFiles(b, { drive: letter, name: all[top + row].name });
      screen.move(0, row);
      screen.print("     ");
      all = look();
      top = row = 0;
      if (!all.length) return;
      draw();
    } else if (key === "L") {
      if (!(yield* ask("L"))) continue;
      leave();
      loadProgram(b, { drive: letter, name: all[top + row].name });
      throw new Finish();
    }
  }
}
