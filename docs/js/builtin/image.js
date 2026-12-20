// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体の「ROM のあるところ」（C0000h〜FFFFFh）を作る。
//
// 働きは JavaScript がまねるので、ここにあるのは、機械語のプログラムが読む表（字形、キーの表、装置のヘッダ）と、
// 入口の印だけ。プログラムが入口を呼ぶと、CPU はそこで止まり（ブレークポイント）、machine.js が働きをまねてから、
// 戻りの命令（Stub.Return）へ進める。空きは疑似乱数で埋める（ROM の中身を乱数の種にするゲームがある）。
import { codesOf } from "./bytes.js";
import { Font, HardwareToMatrix, KeyTables } from "./tables.js";

/** ROM のある範囲の初めの番地。 */
export const RomStart = 0xc0000;
const RomSize = 0x40000;

/** 表の番地。 */
export const Table = {
  Font: 0xe0000,
  InsertGlyph: 0xe0600,
  Matrix: 0xe0610,
  Keys: 0xe0680, // 62h バイトの表が 6 枚
  Headers: 0xe0900,
};
/** 変換表 1 枚の大きさ（行列コードの数）。 */
export const KeyTableSize = 0x62;

/** CPU が実際に動かす、短い命令の並び。 */
export const Stub = {
  Work: 0xf0000, // JavaScript が働いている間、時間を過ごすところ
  Wait: 0xf0010, // キーを待つ間、時間を過ごすところ（番地が変わるので、待っていると見分けられる）
  Return: 0xf0020, // RETF
  ReturnInterrupt: 0xf0022, // RETI
  Read: 0xf0024, // MV A,[X]、RETF（I/O を読む PEEK）
  Write: 0xf0028, // MV [X],A、RETF（I/O へ書く POKE）
};
/** Stub.Wait の終わり（この番地の前まで）。 */
export const WaitEnd = Stub.Wait + 8;

/** CPU が来たら止めて、JavaScript が受け持つところ。 */
export const Trap = {
  Interrupt: 0xf0100, // 割り込みのベクタ
  InterruptDone: 0xf0104, // プログラムの割り込みの処理から戻ったところ
  Returned: 0xf0108, // JavaScript から呼んだ機械語が戻ったところ
  Reset: 0xf010c,
  Vector: 0xf0120, // 割り込みの要因 × 4（RAM のベクタの初めの値。プログラムが前の処理へつなぐときに来る）
  Device: 0xf0140, // 装置の番号 × 4（ヘッダの入口）
  Reserve: 0xfffd8, // 機械語エリアを確保する
  BasicIocs: 0xfffdc, // CALL で IOCS を呼ぶ
  Fcs: 0xfffe4,
  Iocs: 0xfffe8,
};

/** 装置のヘッダの並び：番号、属性、ドライブ名。 */
export const Devices = [
  [0, 0xa2, "STDO:SCRN:"],
  [1, 0xa1, "STDI:KYBD:"],
  [2, 0xd3, "COM:"],
  [3, 0xa2, "STDL:PRN:"],
  [4, 0xd7, "CAS:"],
  [6, 0xc3, "S1:S2:S3:"],
  [5, 0x83, "E:F:G:"],
  [9, 0x00, ""],
  [7, 0x00, "X:Y:"],
  [8, 0x00, "SYSTM:"],
];

/**
 * 番地を 3 バイト（下の桁から）にする。
 * @param {number} a 番地。
 * @returns {number[]}
 */
export const address3 = a => [a & 0xff, (a >> 8) & 0xff, (a >> 16) & 0xff];

/**
 * 256KB のイメージを作る（いつも同じ中身になる）。
 * @returns {Uint8Array} C0000h〜FFFFFh に置く 256KB。
 */
export function buildImage() {
  const rom = new Uint8Array(RomSize);
  const put = (at, data) => rom.set(data, at - RomStart);
  let x = 0x1f2e3d4c;
  for (let i = 0; i < RomSize; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    rom[i] = x >>> 11;
  }
  put(Table.Font, Font);
  put(Table.InsertGlyph, [0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0]);
  put(Table.Matrix, HardwareToMatrix);
  put(Table.Keys, KeyTables);
  let at = Table.Headers;
  Devices.forEach(([device, attribute, names], i) => {
    const size = 8 + names.length + 1,
      next = i === Devices.length - 1 ? 0xfffff : at + size;
    put(at, [...address3(next), device, attribute, ...address3(Trap.Device + device * 4)]);
    put(at + 8, [...codesOf(names), 0]);
    at += size;
  });
  put(Stub.Work, [0x13, 0x02]); // JR 自分
  put(Stub.Wait, [0, 0, 0, 0, 0, 0, 0x13, 0x08]); // NOP 6 つと、先頭への JR
  put(Stub.Return, [0x07]);
  put(Stub.ReturnInterrupt, [0x01]);
  put(Stub.Read, [0x90, 0x04, 0x07]);
  put(Stub.Write, [0xb0, 0x04, 0x07]);
  put(0xffff0, [7, 2, 0x43]); // ROM の版を見るプログラムのために、7.2 と同じ所に同じ数を置く
  put(0xffffa, [...address3(Trap.Interrupt), ...address3(Trap.Reset)]);
  return rom;
}

/**
 * CPU を止める番地の一覧：ROM の範囲のうち、Stub のほかのすべて。
 * @returns {Uint32Array}
 */
export function trapAddresses() {
  const run = new Set();
  for (const [from, length] of [
    [Stub.Work, 2],
    [Stub.Wait, 8],
    [Stub.Return, 1],
    [Stub.ReturnInterrupt, 1],
    [Stub.Read, 3],
    [Stub.Write, 3],
  ])
    for (let i = 0; i < length; i++) run.add(from + i);
  const list = [];
  for (let a = RomStart; a < RomStart + RomSize; a++) if (!run.has(a)) list.push(a);
  return Uint32Array.from(list);
}
