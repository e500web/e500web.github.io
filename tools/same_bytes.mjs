// 内蔵の本体が ROM のある所（C0000h〜FFFFFh）に置くバイトと、純正 ROM で、同じバイトの並びがどれだけあるかを測る。
// 使い方：node tools/same_bytes.mjs ROM のファイル…
//
// 純正 ROM のバイトは表示しない。置いたものごとに、8 バイト以上続けて同じ所の合計、数、最も長いものだけを出す。
// 同じ値が続くだけの並びは数えない。
import { readFileSync } from "node:fs";
import { Devices, RomStart, Stub, Table, buildImage } from "../docs/js/builtin/image.js";

const Least = 8;
const headerSize = Devices.reduce((sum, [, , names]) => sum + 8 + names.length + 1, 0);
/** 置いたもの：番地、長さ、名前。ほかは疑似乱数。 */
const Parts = [
  [Table.Font, 0x600, "字形"],
  [Table.InsertGlyph, 6, "挿入の字形"],
  [Table.Matrix, 0x60, "キーの番号の表"],
  [Table.Keys, 0x62 * 6, "キーの表"],
  [Table.Headers, headerSize, "装置のヘッダ"],
  [Stub.Work, Stub.Write + 3 - Stub.Work, "時間を過ごす短い命令"],
  [0xffff0, 3, "版の数"],
  [0xffffa, 6, "割り込みとリセットの番地"],
];

/**
 * data[start, end) のうち、genuine のどこかと Least バイト以上続けて同じ所。
 * @returns {number[]} 同じ所の長さの並び。
 */
function runs(data, genuine, start, end) {
  const index = new Map();
  for (let i = 0; i + Least <= genuine.length; i++) {
    const key = genuine.subarray(i, i + Least).join();
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(i);
  }
  const found = [];
  for (let i = start; i + Least <= end;) {
    const bytes = data.subarray(i, i + Least),
      places = index.get(bytes.join());
    if (!places || bytes.every(b => b === bytes[0])) {
      i++;
      continue;
    }
    let best = 0;
    for (const p of places.slice(0, 4000)) {
      let n = Least;
      while (i + n < end && p + n < genuine.length && data[i + n] === genuine[p + n]) n++;
      best = Math.max(best, n);
    }
    found.push(best);
    i += best;
  }
  return found;
}

const image = buildImage();
for (const file of process.argv.slice(2)) {
  const genuine = new Uint8Array(readFileSync(file));
  console.log(`${file}（${genuine.length} バイト）と ${Least} バイト以上続けて同じ所`);
  let placed = 0;
  for (const [address, length, name] of Parts) {
    const found = runs(image, genuine, address - RomStart, address - RomStart + length),
      same = found.reduce((a, b) => a + b, 0);
    placed += length;
    console.log(
      `  ${name}：${length} バイトのうち ${same} バイト（${found.length} か所、最も長いもの ${Math.max(0, ...found)} バイト）`,
    );
  }
  const inPart = i => Parts.some(([address, length]) => i >= address - RomStart && i < address - RomStart + length);
  let rest = 0;
  for (let i = 0; i < image.length;) {
    if (inPart(i)) {
      i++;
      continue;
    }
    let end = i;
    while (end < image.length && !inPart(end)) end++;
    rest += runs(image, genuine, i, end).reduce((a, b) => a + b, 0);
    i = end;
  }
  console.log(`  疑似乱数の所：${image.length - placed} バイトのうち ${rest} バイト`);
}
