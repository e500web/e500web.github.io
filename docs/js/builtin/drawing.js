// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の、点と線の文：PSET、PRESET、LINE、GCURSOR、GPRINT。
import { syntax } from "./errors.js";
import { ms } from "./cpu.js";
import { toInt } from "./num.js";
import { Dot, DotColumns, MostDrawTime, Rows, Sys } from "./screen.js";

const Comma = 0x2c,
  Semicolon = 0x3b,
  Minus = 0x2d;
/** GPRINT の時間（ミリ秒）：1 列、画面の左右の外の 1 列、文字の行にそろわないときの 1 行、2 つ目からの項目。 */
const ColumnTime = 1.86,
  AsideTime = 1.4,
  SplitTime = 0.5,
  ItemTime = 0.9;
const Solid = 0xffff;

/** 「(x,y)」。 */
function point(b) {
  const [x, y] = b.expr.pair().map(v => toInt(v, -32768, 32768));
  return { x, y };
}
/** 1 文字の指定（S、R、X、B、BF）。後ろに名前が続けば変数なので、読まない。 @returns {string} なければ空。 */
function letters(b, choices) {
  const { expr } = b;
  expr.peek();
  return (
    choices.find(word => {
      const isName = /[A-Z0-9]/.test(String.fromCharCode(expr.byte(b.pos + word.length)));
      if (isName || [...word].some((c, i) => expr.byte(b.pos + i) !== c.charCodeAt(0))) return false;
      b.pos += word.length;
      return true;
    }) ?? ""
  );
}
const Modes = { S: Dot.Set, R: Dot.Clear, X: Dot.Invert };

/** PSET (x,y)[,X]、PRESET (x,y)。 */
export function* pset(b, mode) {
  const { x, y } = point(b);
  if (mode === Dot.Set && b.expr.accept(Comma)) mode = letters(b, ["X"]) ? Dot.Invert : syntax();
  b.m.w8(Sys.DotMode, mode); // 書き方は、機械語から呼ぶ働きのために残す（LINE、GPRINT も）
  b.m.screen.plot(x, y, mode);
  yield* b.afterOutput();
}

/** 後ろが文の終わり（comma なら「,」でもよい）の、文字の指定。式の始めなら、読まない。 @returns {string} なければ空。 */
function option(b, choices, comma) {
  const { pos } = b,
    word = letters(b, choices);
  if (b.atEnd() || (comma && b.expr.peek() === Comma)) return word;
  b.pos = pos;
  return "";
}
const Boxes = ["BF", "B"];

/** LINE [(x,y)]-(x,y)[,S|R|X][,模様][,B|BF]。 */
export function* line(b) {
  const { expr, m } = b,
    from = expr.peek() === 0x28 ? point(b) : b.lineEnd;
  expr.expect(Minus);
  const to = point(b);
  b.lineEnd = to;
  let mode = Dot.Set,
    pattern = Solid,
    box = "",
    more = expr.accept(Comma);
  const word = more && option(b, ["S", "R", "X"], true);
  if (word) {
    mode = Modes[word];
    more = expr.accept(Comma);
  }
  if (more && !(box = option(b, Boxes))) {
    const bits = expr.integer(0, 0xffff);
    pattern = ((bits & 0xff) << 8) | (bits >> 8); // 下のバイトから使う
    if (expr.accept(Comma)) box = option(b, Boxes) || syntax();
  }
  let time = 0;
  const draw = (x0, y0, x1, y1, skip) => {
    const done = m.screen.line(x0, y0, x1, y1, mode, pattern, skip);
    ({ pattern } = done);
    time += done.time;
  };
  if (box === "BF") ({ pattern, time } = m.screen.fill(from.x, from.y, to.x, to.y, mode, pattern));
  else if (box && from.x !== to.x && from.y !== to.y) {
    // 角の点は、1 回だけ描く
    draw(from.x, from.y, to.x, from.y, 0);
    draw(to.x, from.y, to.x, to.y, 1);
    draw(to.x, to.y, from.x, to.y, 1);
    draw(from.x, to.y, from.x, from.y + Math.sign(to.y - from.y), 1);
  } else draw(from.x, from.y, to.x, to.y, 0);
  m.w8(Sys.DotMode, mode);
  m.w16(Sys.Pattern, pattern);
  b.cost += ms(Math.min(time, MostDrawTime));
  yield* b.afterOutput();
}

/** GCURSOR (x,y)。 */
export function gcursor(b) {
  b.dot = point(b);
}

/** GPRINT 式|"16 進"[;…]。 */
export function* gprint(b) {
  const { expr, m, dot } = b;
  const column = bits => {
    const top = dot.y - 7,
      // 文字の行にそろわない列は、かかる 2 行のうち、画面の中の行だけ書く
      split = top & 7 ? [top >> 3, (top >> 3) + 1].filter(row => row >= 0 && row < Rows).length : 0,
      aside = dot.x < 0 || dot.x >= DotColumns;
    m.screen.column(dot.x++, top, bits, 0);
    b.cost += ms(aside ? AsideTime : ColumnTime + split * SplitTime);
  };
  m.w8(Sys.DotMode, 0);
  let stay = false;
  while (!b.atEnd()) {
    if (stay) b.cost += ms(ItemTime);
    const v = expr.logic();
    if (typeof v === "string")
      for (const pair of v.match(/../gs) ?? []) {
        if (!/^[0-9A-F]{2}$/i.test(pair)) syntax();
        column(parseInt(pair, 16));
      }
    else column(toInt(expr.plain(v), 0, 255));
    stay = expr.accept(Semicolon);
    if (!stay && !b.atEnd()) syntax();
  }
  if (!stay) dot.x = 0;
  yield* b.afterOutput();
}
