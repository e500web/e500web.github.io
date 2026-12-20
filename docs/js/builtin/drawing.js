// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の BASIC の、点と線の文：PSET、PRESET、LINE、GCURSOR、GPRINT。
import { syntax } from "./errors.js";
import { ms } from "./cpu.js";
import { toInt } from "./num.js";
import { Dot } from "./screen.js";

const Comma = 0x2c,
  Semicolon = 0x3b,
  Minus = 0x2d;
/** 線の 1 ドットと、GPRINT の 1 列の時間（ミリ秒）。 */
const DotTime = 0.75,
  ColumnTime = 1.6;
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

/** PSET (x,y)[,S|R|X]、PRESET (x,y)。 */
export function* pset(b, mode) {
  const { x, y } = point(b);
  if (b.expr.accept(Comma)) mode = Modes[letters(b, ["S", "R", "X"])] ?? syntax();
  b.m.screen.plot(x, y, mode);
  yield* b.afterOutput();
}

/** LINE [(x,y)]-(x,y)[,S|R|X][,模様][,B|BF]。 */
export function* line(b) {
  const { expr, m } = b,
    from = expr.peek() === 0x28 ? point(b) : b.lineEnd;
  expr.expect(Minus);
  const to = point(b);
  b.lineEnd = to;
  let mode = Dot.Set,
    pattern = Solid,
    box = "";
  while (expr.accept(Comma)) {
    if (expr.peek() === Comma) continue;
    const word = letters(b, ["BF", "B", "S", "R", "X"]);
    if (!word) pattern = expr.integer(-0x800000, 0x7fffff) & 0xffff;
    else if (word[0] === "B") box = word;
    else mode = Modes[word];
  }
  let dots = 0;
  const draw = (x0, y0, x1, y1) => {
    const drawn = m.screen.line(x0, y0, x1, y1, mode, pattern);
    ({ pattern } = drawn);
    dots += drawn.dots;
  };
  if (box === "BF") {
    for (let y = Math.max(-1, Math.min(from.y, to.y)); y <= Math.min(32, Math.max(from.y, to.y)); y++) {
      pattern = Solid;
      draw(from.x, y, to.x, y);
    }
  } else if (box) {
    draw(from.x, from.y, to.x, from.y);
    draw(to.x, from.y, to.x, to.y);
    draw(to.x, to.y, from.x, to.y);
    draw(from.x, to.y, from.x, from.y);
  } else draw(from.x, from.y, to.x, to.y);
  b.cost += ms(Math.min(dots, 8000) * DotTime);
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
    m.screen.column(dot.x++, dot.y - 7, bits, 0);
    b.cost += ms(ColumnTime);
  };
  let stay = false;
  while (!b.atEnd()) {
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
