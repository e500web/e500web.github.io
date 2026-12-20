// SPDX-License-Identifier: GPL-2.0-or-later
// 本体が保存した形（中間コード）の BASIC を、テキストに戻す。
// 行は「行番号 2 バイト（上の桁から）・長さ（0D まで）・中身・0D」。中身はキーワードが FE xx、数値が 1D と 7 か 12 バイト、
// 飛び先の行番号が 1F と 2 バイト、ラベルが「*」のあとに 1C 00 00 と名前、IF・ELSE・注釈のあとに 1E と長さ 1 バイト。
// 実行すると、通った飛び先は「00 と、行の位置 2 バイト（下の桁から）」に変わる。

/** 命令のキーワード（後ろに空白を入れて書く）。 */
const Statements = new Map([
  [0x0b, "BTEXT$"],
  [0x0c, "BDATA$"],
  [0x0d, "MEM$"],
  [0x10, "RUN"],
  [0x11, "NEW"],
  [0x12, "CONT"],
  [0x13, "PASS"],
  [0x14, "LIST"],
  [0x15, "LLIST"],
  [0x16, "CLOAD"],
  [0x17, "MERGE"],
  [0x18, "LOAD"],
  [0x19, "RENUM"],
  [0x1a, "AUTO"],
  [0x1b, "DELETE"],
  [0x1c, "FILES"],
  [0x1d, "INIT"],
  [0x20, "CSAVE"],
  [0x21, "OPEN"],
  [0x22, "CLOSE"],
  [0x23, "SAVE"],
  [0x24, "CONSOLE"],
  [0x25, "RANDOMIZE"],
  [0x26, "DEGREE"],
  [0x27, "RADIAN"],
  [0x28, "GRAD"],
  [0x29, "BEEP"],
  [0x2a, "WAIT"],
  [0x2b, "GOTO"],
  [0x2c, "TRON"],
  [0x2d, "TROFF"],
  [0x2e, "CLEAR"],
  [0x2f, "USING"],
  [0x30, "DIM"],
  [0x31, "CALL"],
  [0x32, "POKE"],
  [0x33, "GPRINT"],
  [0x34, "PSET"],
  [0x35, "PRESET"],
  [0x36, "BASIC"],
  [0x37, "TEXT"],
  [0x3a, "ERASE"],
  [0x3b, "LFILES"],
  [0x3c, "KILL"],
  [0x3d, "COPY"],
  [0x3e, "NAME"],
  [0x3f, "SET"],
  [0x40, "LTEXT"],
  [0x41, "GRAPH"],
  [0x42, "LF"],
  [0x43, "CSIZE"],
  [0x44, "COLOR"],
  [0x46, "DEFDBL"],
  [0x47, "DEFSNG"],
  [0x50, "CLS"],
  [0x51, "LOCATE"],
  [0x52, "TO"],
  [0x53, "STEP"],
  [0x54, "THEN"],
  [0x55, "ON"],
  [0x56, "IF"],
  [0x57, "FOR"],
  [0x58, "LET"],
  [0x59, "REM"],
  [0x5a, "END"],
  [0x5b, "NEXT"],
  [0x5c, "STOP"],
  [0x5d, "READ"],
  [0x5e, "DATA"],
  [0x5f, "PAUSE"],
  [0x60, "PRINT"],
  [0x61, "INPUT"],
  [0x62, "GOSUB"],
  [0x64, "LPRINT"],
  [0x65, "RETURN"],
  [0x66, "RESTORE"],
  [0x67, "CHAIN"],
  [0x68, "GCURSOR"],
  [0x69, "LINE"],
  [0x6a, "LLINE"],
  [0x6b, "RLINE"],
  [0x6c, "GLCURSOR"],
  [0x6d, "SORGN"],
  [0x6e, "CROTATE"],
  [0x6f, "CIRCLE"],
  [0x70, "PAINT"],
  [0x71, "OUTPUT"],
  [0x72, "APPEND"],
  [0x73, "AS"],
  [0x74, "ARUN"],
  [0x75, "AUTOGOTO"],
  [0x76, "ELSE"],
  [0x77, "RESUME"],
  [0x78, "ERROR"],
  [0x79, "KEY"],
]);
/** 関数と演算子のキーワード。 */
const Functions = new Map([
  [0x80, "MDF"],
  [0x81, "REC"],
  [0x82, "POL"],
  [0x83, "ROT"],
  [0x84, "DECI"],
  [0x85, "HEX"],
  [0x86, "TEN"],
  [0x87, "RCP"],
  [0x88, "SQU"],
  [0x89, "CUR"],
  [0x8a, "HSN"],
  [0x8b, "HCS"],
  [0x8c, "HTN"],
  [0x8d, "AHS"],
  [0x8e, "AHC"],
  [0x8f, "AHT"],
  [0x90, "FACT"],
  [0x91, "LN"],
  [0x92, "LOG"],
  [0x93, "EXP"],
  [0x94, "SQR"],
  [0x95, "SIN"],
  [0x96, "COS"],
  [0x97, "TAN"],
  [0x98, "INT"],
  [0x99, "ABS"],
  [0x9a, "SGN"],
  [0x9b, "DEG"],
  [0x9c, "DMS"],
  [0x9d, "ASN"],
  [0x9e, "ACS"],
  [0x9f, "ATN"],
  [0xa0, "RND"],
  [0xa1, "AND"],
  [0xa2, "OR"],
  [0xa3, "NOT"],
  [0xa4, "PEEK"],
  [0xa5, "XOR"],
  [0xa7, "EVAL"],
  [0xad, "POINT"],
  [0xae, "PI"],
  [0xaf, "FRE"],
  [0xb0, "EOF"],
  [0xb1, "DSKF"],
  [0xb2, "LOF"],
  [0xb3, "LOC"],
  [0xb6, "NCR"],
  [0xb7, "NPR"],
  [0xbe, "AER"],
  [0xbf, "CUB"],
  [0xc0, "ERN"],
  [0xc1, "ERL"],
  [0xd0, "ASC"],
  [0xd1, "VAL"],
  [0xd2, "LEN"],
  [0xe8, "OPEN$"],
  [0xe9, "INKEY$"],
  [0xea, "MID$"],
  [0xeb, "LEFT$"],
  [0xec, "RIGHT$"],
  [0xf0, "CHR$"],
  [0xf1, "STR$"],
  [0xf2, "HEX$"],
]);
/** 前後に空白を入れて書く演算子（AND・OR・NOT・XOR）。 */
const Operators = new Set([0xa1, 0xa2, 0xa3, 0xa5]);
const Keyword = 0xfe,
  NumberMark = 0x1d,
  Line = 0x1f,
  Label = 0x1c,
  Passed = 0x03, // これ以下なら、実行して行の位置に変わった飛び先（位置の上の桁、続く 2 バイトは下の桁から）
  Skip = 0x1e, // 長さ 1 バイトが続く（読み飛ばすためのもの）
  Rem = 0x59,
  Else = 0x76,
  Data = 0x5e,
  Quote = 0x22,
  Colon = 0x3a,
  Comment = 0x27,
  Star = 0x2a;
/** 保存した形の中で、最初の行がある位置。 */
const FirstLine = 0x13;
/** 「行の位置」は、保存した形の中の位置よりこれだけ大きい（区画の先頭から、行の前の 0D まで）。 */
const PassedBase = 0x21;

/**
 * 行を順に取り出す。
 * @param {Uint8Array} file 保存した形の BASIC（basicram.js の isSavedBasic() が true のもの）。
 * @returns {{at: number, number: number, start: number, end: number}[]} at：行の先頭、number：行番号、
 *   start・end：中身の範囲（end は 0D の位置）。
 */
function linesOf(file) {
  const lines = [];
  for (let at = FirstLine; at < file.length - 1; at += 3 + file[at + 2])
    lines.push({ at, number: (file[at] << 8) | file[at + 1], start: at + 3, end: at + 2 + file[at + 2] });
  return lines;
}

/**
 * 行の中身を、1 つずつの要素に分ける。
 * @param {Uint8Array} file 保存した形の BASIC。
 * @param {{start: number, end: number}} line linesOf() の要素。
 * @returns {{kind: string, at: number, end: number}[]} kind は "keyword"・"number"・"line"・"label"・"skip"・"text"
 *   （文字列・注釈・DATA の項目、そのまま出すもの）・"char"。
 */
function partsOf(file, { start, end }) {
  const parts = [];
  let at = start;
  const take = (kind, length) => {
    const next = Math.min(end, at + length);
    parts.push({ kind, at, end: next });
    at = next;
  };
  while (at < end) {
    const code = file[at];
    if (code === Keyword) {
      const word = file[at + 1];
      take("keyword", 2);
      if (word === Rem) {
        if (file[at] === Skip) take("skip", 2);
        if (at < end) take("text", end - at);
      } else if (word === Data) {
        let to = at;
        for (let quoted = false; to < end && (quoted || file[to] !== Colon); to++)
          if (file[to] === Quote) quoted = !quoted;
        if (to > at) take("text", to - at);
      }
    } else if (code === NumberMark) take("number", file[at + 1] & 1 ? 13 : 8);
    else if (code === Line) take("line", 3);
    else if (code === Label || code <= Passed) take(file[at - 1] === Star ? "label" : "line", 3);
    else if (code === Skip) take("skip", 2);
    else if (code === Quote) {
      const close = file.indexOf(Quote, at + 1);
      take("text", (close < 0 || close >= end ? end : close + 1) - at);
    } else if (code === Comment) {
      take("char", 1);
      if (file[at] === Skip) take("skip", 2);
      if (at < end) take("text", end - at);
    } else take("char", 1);
  }
  return parts;
}

/**
 * 実行して「行の位置」に変わった飛び先を、打ち込んだときの形（行番号とラベル）に戻す。
 * @param {Uint8Array} file 保存した形の BASIC。
 * @returns {Uint8Array} 戻したもの（新しい配列）。
 */
export function restoreTargets(file) {
  const restored = file.slice(),
    lines = linesOf(file),
    numbers = new Map(lines.map(line => [line.at + PassedBase, line.number]));
  for (const line of lines)
    for (const { kind, at } of partsOf(file, line)) {
      if (file[at] > Passed) continue;
      const number = numbers.get((file[at] << 16) | file[at + 1] | (file[at + 2] << 8));
      if (kind === "label") restored.set([Label, 0, 0], at);
      else if (kind === "line" && number !== undefined) restored.set([Line, number >> 8, number & 0xff], at);
    }
  return restored;
}

/**
 * BASIC の数値を、打ち込める文字にする。
 * @param {Uint8Array} bytes 符号（ビット 0 が倍精度、ビット 3 が負）、10 進の指数、BCD の桁（d.ddd…）。
 * @returns {string}
 */
function numberText(bytes) {
  const double = bytes[0] & 1,
    exponent = (bytes[1] << 24) >> 24,
    places = double ? 20 : 10;
  const digits = [...bytes.subarray(2)]
    .map(b => b.toString(16).padStart(2, "0"))
    .join("")
    .replace(/0+$/, "");
  const sign = bytes[0] & 8 ? "-" : "",
    mark = double && digits.length <= 10 ? "#" : ""; // 10 桁までの倍精度は、# がないと単精度になる
  if (!digits) return "0" + mark;
  if (exponent >= 0 && exponent < places) {
    const fraction = digits.slice(exponent + 1);
    return sign + digits.slice(0, exponent + 1).padEnd(exponent + 1, "0") + (fraction && "." + fraction) + mark;
  }
  if (exponent < 0 && exponent >= -5) return `${sign}0.${"0".repeat(-exponent - 1)}${digits}${mark}`;
  const fraction = digits.slice(1);
  return `${sign}${digits[0]}${fraction && "." + fraction}${double ? "D" : "E"}${exponent}`;
}

/**
 * 本体の文字を Unicode にする。
 * @param {number} code 本体の文字コード。
 * @returns {string} ASCII か半角カナ。ほかの文字（罫線など）は ""。
 */
function character(code) {
  if (code >= 0x20 && code < 0x7f) return String.fromCharCode(code);
  if (code >= 0xa1 && code <= 0xdf) return String.fromCharCode(0xff61 + code - 0xa1);
  return "";
}

/**
 * テキストの BASIC にする。
 * @param {Uint8Array} file 保存した形の BASIC。
 * @returns {{text: string, lost: number}} text：行番号の付いた行（改行は CR LF）。lost：テキストにできず「?」にした文字の数。
 */
export function basicText(file) {
  const source = restoreTargets(file);
  let lost = 0,
    text = "";
  for (const line of linesOf(source)) {
    let out = "";
    /** 前が名前や数などのとき、続けて書くとつながって読まれるので、空白を入れる。 */
    const separate = () => {
      if (/[A-Z0-9$#)"]$/i.test(out)) out += " ";
    };
    const parts = partsOf(source, line);
    parts.forEach(({ kind, at, end }, i) => {
      const next = parts.slice(i + 1).find(part => part.kind !== "skip");
      if (kind === "line") {
        separate();
        out += (source[at + 1] << 8) | source[at + 2];
      } else if (kind === "number") {
        if (/(^|[^A-Z])[A-Z][A-Z0-9]*$/i.test(out) && !out.endsWith(" ")) separate();
        out += numberText(source.subarray(at + 1, end));
      } else if (kind === "text" || kind === "char") {
        // ELSE と ' の前の「:」は本体が足したもので、打つときは要らない
        const follows = next && source[next.at];
        const added = follows === Comment || (follows === Keyword && source[next.at + 1] === Else);
        if (kind === "char" && source[at] === Colon && added) return;
        for (const code of source.subarray(at, end)) {
          const ch = character(code);
          if (!ch) lost++;
          out += ch || "?";
        }
      } else if (kind === "keyword") {
        const code = source[at + 1],
          word = Statements.get(code) ?? Functions.get(code);
        if (!word) lost++;
        const label = out.endsWith("*") && Statements.has(code); // ラベルの名前の一部（*TOP の TO など）
        if (!label) separate();
        out += word ?? "?";
        if (!next || label || source[next.at] === Colon) return;
        const first = source[next.at];
        if (Statements.has(code) || Operators.has(code) || (first !== 0x28 && /[A-Z&.]/.test(character(first))))
          out += " ";
        else if (next.kind === "number") out += " ";
      }
    });
    text += `${line.number} ${out.trimEnd()}\r\n`;
  }
  return { text, lost };
}
