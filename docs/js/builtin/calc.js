// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の IOCS の計算（装置 9）：機械語のプログラムが使う、数と文字列の計算。
//
// 値は内部 RAM の (BP) と (BP+15) に 15 バイトずつ置く：符号、指数、0、仮数 7 バイト（倍精度は 12 バイト）。
// 文字列は 80h、番地 3 バイト、長さ。値が 2 つの計算では BP が 15 進み、答えは新しい (BP) に入る。
import { codesOf, textOf } from "./bytes.js";
import { BasicError, Fault } from "./errors.js";
import { Im, ms } from "./cpu.js";
import * as math from "./math.js";
import * as num from "./num.js";
import { readNumber } from "./expr.js";

const ValueSize = 15,
  TextMark = 0x80;
/** 2 進にできる大きさの上限と、超えたときのエラー。 */
const MostBinary = 1n << 20n;
const sign = a => {
  const one = num.fromInt(a.neg ? -1 : 1);
  return a.zero ? a : a.double ? num.toDouble(one) : one;
};
const truth = v => num.fromInt(v ? -1 : 0);

/** 比べる命令：順序（−1、0、1）を受け取る。 */
const Orders = [o => o !== 0, o => o < 0, o => o > 0, o => o === 0, o => o <= 0, o => o >= 0];
/** 41h〜5Bh、70h〜79h の働き。[値の数, 関数]。関数の引数は、先に書いた値、後の値、角度の単位。 */
const Commands = new Map([
  ...Orders.flatMap((test, i) => {
    const work = (a, b) =>
      truth(test(typeof a === "string" ? Math.sign(a > b ? 1 : a < b ? -1 : 0) : num.compare(a, b)));
    return [
      [0x41 + i, [2, work]],
      [0x70 + i, [2, work]],
    ];
  }),
  ...[num.add, num.subtract, num.multiply, num.divide, math.power].map((work, i) => [0x47 + i, [2, work]]),
  ...[
    math.exp_,
    ...[math.sin, math.cos, math.tan, math.asn, math.acs, math.atn],
    ...[math.deg, math.dms, num.absolute, num.floor, sign],
    ...[(a, unit, m) => m.basic.expr.random(num.toSingle(a)), math.sqr, math.log, math.ln_],
  ].map((work, i) => [0x4c + i, [1, work]]),
  [0x76, [1, s => num.fromInt(s ? s.charCodeAt(0) : 0)]],
  [0x77, [1, a => String.fromCharCode(num.toInt(a, 0, 255))]],
  [0x78, [1, a => (a.neg ? "" : " ") + num.text(num.cutOff(a))]],
  [0x79, [1, s => readNumber(s).num]],
]);
/** 文字列を受け取る命令（70h〜75h の比較と、ASC、VAL）。 */
const takesText = command => (command >= 0x70 && command <= 0x76) || command === 0x79;

/** 値を読む。 @param {import("./machine.js").BuiltinCore} m @param {number} at 内部 RAM の番地。 */
function readValue(m, at) {
  const byte = i => m.i8(at + i),
    mark = byte(0);
  if (mark & TextMark) return textOf(m.read(byte(1) | (byte(2) << 8) | (byte(3) << 16), byte(4)));
  const double = (mark & 1) !== 0,
    size = double ? 12 : 7;
  let digits = "";
  for (let i = 0; i < size; i++) digits += (byte(3 + i) >> 4) + "" + (byte(3 + i) & 15);
  const e = (byte(1) << 24) >> 24;
  return num.normal((mark & 8) !== 0, BigInt(digits), e - size * 2 + 1, double);
}
/** 値を書く。文字列の中身は、ROM を呼んでいる間だけ使う場所に置く。 */
function writeValue(m, at, value) {
  let bytes;
  if (typeof value === "string") {
    const place = m.system.direct;
    m.store(place, codesOf(value));
    bytes = [TextMark, place & 0xff, (place >> 8) & 0xff, place >> 16, value.length];
  } else {
    const digits = value.zero ? "0".repeat(value.digits) : value.m.toString();
    bytes = [
      (value.neg ? 8 : 0) | (value.double ? 1 : 0),
      value.e & 0xff,
      0,
      ...digits.match(/../g).map(pair => parseInt(pair, 16)),
    ];
  }
  for (let i = 0; i < ValueSize; i++) m.wi8(at + i, bytes[i] ?? 0);
}

/** 7Eh：数 → 20 ビットの 2 進。 */
function toBinary(m, at) {
  const value = readValue(m, at);
  if (typeof value === "string") throw new BasicError(Fault.Type);
  const whole = num.toBig(num.absolute(value));
  if (whole >= MostBinary) throw new BasicError(Fault.OutOfRange);
  const n = Number(whole);
  if (!n) m.wi8(at, 0);
  for (let i = 1; i < 10; i++) m.wi8(at + i, i < 4 ? (n >> (8 * (i - 1))) & 0xff : 0);
}
/** 7Fh：20 ビットの 2 進 → 数。 */
function fromBinary(m, at) {
  const n = m.i8(at + 1) | (m.i8(at + 2) << 8) | ((m.i8(at + 3) & 15) << 16);
  writeValue(m, at, num.fromInt(m.i8(at) & 8 ? -n : n));
}

/**
 * 計算の命令。
 * @param {import("./machine.js").BuiltinCore} m 本体。
 * @param {number} command
 * @param {object} call 引数と結果（iocs.js の start()）。
 * @returns {number} かかる時間（サイクル）。
 */
export function calculate(m, command, call) {
  const bp = m.i8(Im.BP),
    [count, work] =
      command === 0x7e ? [1, toBinary] : command === 0x7f ? [1, fromBinary] : (Commands.get(command) ?? []);
  call.a = 0;
  // 行列と統計（CH が 0 でない）は、使えない
  if (m.i8(Im.CH) || !work) {
    call.a = m.i8(Im.CH) ? Fault.OutOfMemory : 3;
    call.c = 1;
    return ms(0.2);
  }
  try {
    if (command >= 0x7e) work(m, bp);
    else {
      const unit = m.r8(m.basic.expr.angleAt),
        values = [readValue(m, bp)];
      if (count === 2) values.unshift(readValue(m, (bp + ValueSize) & 0xff));
      if (values.some(v => (typeof v === "string") !== takesText(command))) throw new BasicError(Fault.Type);
      const answer = count === 2 ? work(...values) : work(values[0], unit, m),
        at = (bp + ValueSize * (count - 1)) & 0xff;
      m.wi8(Im.BP, at);
      writeValue(m, at, answer);
    }
  } catch (error) {
    if (!(error instanceof BasicError)) throw error;
    call.a = error.number;
    call.c = 1;
    m.wi8(Im.BP, bp + ValueSize * count);
  }
  return ms(command < 0x4c || command >= 0x70 ? 2 : 20);
}
