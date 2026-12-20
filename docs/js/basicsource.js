// SPDX-License-Identifier: GPL-2.0-or-later
// テキストの BASIC を、本体が LOAD できる行の並びにする（文字コードと、行番号のない行や打てない文字の扱い）。

/**
 * ソースの文字を、本体の文字コードにする。
 * @param {string} ch 1 文字。
 * @returns {number | null} ASCII の 20h〜7Eh、¥（5Ch）、¦（7Ch）、半角カナ（A1h〜DFh）。ほかの文字は null。
 */
function machineCharacter(ch) {
  const c = ch.codePointAt(0);
  if (c >= 0x20 && c < 0x7f) return c;
  if (ch === "¥") return 0x5c;
  if (ch === "¦") return 0x7c;
  return c >= 0xff61 && c <= 0xff9f ? c - 0xff61 + 0xa1 : null;
}

/**
 * ソースを、本体の LOAD で読める行の並びにする（行番号のない行・番号だけの行・空行は省く）。
 * 先頭の BOM と終わりの 1Ah を捨て、タブは空白 1 つにし、行の前後の空白を取る。本体にない文字は省く。
 * @param {string} source BASIC のソース（改行は CR LF・CR・LF のどれでもよい）。
 * @returns {{lines: {number: number, bytes: number[]}[], unsupported: string, unnumbered: number}} lines：行番号と、
 *   番号から始まる行の中身（本体の文字コード）。unsupported：省いた文字を 1 つずつ並べたもの（なければ ""）。
 *   unnumbered：省いた、行番号のない行の数（空行は数えない）。
 */
export function sourceLines(source) {
  const lines = [],
    unsupported = new Set();
  let unnumbered = 0;
  const rawLines = source
    .replace(/^\uFEFF/, "")
    .replace(/\x1a[^]*$/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  for (const raw of rawLines) {
    const line = raw.replace(/\t/g, " ").trim(),
      number = line.match(/^(\d+)\s*[^\d\s]/)?.[1]; // 番号だけの行は、LOAD がエラーになる
    if (number === undefined) {
      if (/^\D/.test(line)) unnumbered++;
      continue;
    }
    const bytes = [];
    for (const ch of line) {
      const code = machineCharacter(ch);
      if (code === null) unsupported.add(ch);
      else bytes.push(code);
    }
    lines.push({ number: +number, bytes });
  }
  return { lines, unsupported: [...unsupported].join(""), unnumbered };
}

/**
 * ファイルの中身を文字列にする（UTF-8、だめなら Shift_JIS）。半角カナの並びが、たまたま UTF-8 のアクセント付きの
 * 文字として読めることがあるので、そういう文字だけのときも Shift_JIS で読む。
 * Shift_JIS の TextDecoder が使えない環境では latin1 で読む。
 * @param {Uint8Array} bytes ファイルの中身。
 * @returns {string} 読んだ文字列。
 */
export function decodeText(bytes) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      beyond = text.match(/[^\x00-\x7f]/gu);
    if (beyond?.every(ch => ch >= "\xc0" && ch <= "\u07ff" && ch !== "×" && ch !== "÷")) throw new Error();
    return text;
  } catch {
    try {
      return new TextDecoder("shift_jis").decode(bytes);
    } catch {
      return new TextDecoder("latin1").decode(bytes);
    }
  }
}
