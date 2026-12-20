// QR コードの作り方を、規格の表の値（バイトモードの最大文字数）と形の決まりで確かめる。
// node tests/qr.test.mjs
import { encodeQr } from "../docs/js/qr.js";

let failures = 0;
/**
 * 結果を 1 行出し、失敗なら数える。
 * @param {any} ok 真なら成功。
 * @param {string} what 何を確かめたか。
 */
const check = (ok, what) => {
  console.log((ok ? "ok   " : "FAIL ") + what);
  if (!ok) failures++;
};
/**
 * 試しに入れるデータ（決まった並びの n バイト）。
 * @param {number} n バイト数。
 * @returns {Uint8Array}
 */
const bytes = n => new Uint8Array(n).map((_, i) => (i * 37 + 11) & 255);

// 型番ごとのバイトモードの最大文字数（JIS X 0510 の表 7 から）。
const capacity = {
  L: { 1: 17, 2: 32, 7: 154, 10: 271, 20: 858, 30: 1732, 40: 2953 },
  M: { 1: 14, 2: 26, 7: 122, 10: 213, 20: 666, 30: 1370, 40: 2331 },
  Q: { 1: 11, 7: 86, 10: 151, 40: 1663 },
  H: { 1: 7, 7: 64, 10: 119, 40: 1273 },
};
for (const [ecc, table] of Object.entries(capacity))
  for (const [v, n] of Object.entries(table)) {
    const fits = encodeQr(bytes(n), ecc),
      over = encodeQr(bytes(n + 1), ecc);
    check(
      fits?.version === +v && (over === null || over.version === +v + 1 || (+v < 40 && over.version > +v)),
      `${ecc} v${v}: ${n} bytes fit (got v${fits?.version}), ${n + 1} need more`,
    );
  }
check(encodeQr(bytes(2954), "L") === null, "2954 bytes do not fit at all");

// 形式情報の 2 つの写しが同じで、BCH の検査に合う。
/**
 * @param {{size: number, get: (x: number, y: number) => boolean}} q encodeQr() の戻り値。
 * @returns {boolean} 形式情報の 2 つの写しが同じで、BCH(15,5) の検査に合い、暗モジュールが暗なら true。
 */
function formatOk(q) {
  const s = q.size,
    b = (x, y) => (q.get(x, y) ? 1 : 0);
  let a = 0,
    c = 0;
  const first = [];
  for (let i = 0; i <= 5; i++) first.push(b(8, i));
  first.push(b(8, 7), b(8, 8), b(7, 8));
  for (let i = 9; i < 15; i++) first.push(b(14 - i, 8));
  const second = [];
  for (let i = 0; i < 8; i++) second.push(b(s - 1 - i, 8));
  for (let i = 8; i < 15; i++) second.push(b(8, s - 15 + i));
  first.forEach((v, i) => (a |= v << i));
  second.forEach((v, i) => (c |= v << i));
  const f = a ^ 0x5412;
  let r = f >>> 10;
  for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
  return a === c && (r & 0x3ff) === (f & 0x3ff) && b(8, s - 8) === 1;
}
for (const n of [5, 100, 500, 1500, 2900]) {
  const q = encodeQr(bytes(n), "L");
  check(
    q.size === q.version * 4 + 17 && formatOk(q),
    `${n} bytes: v${q.version}, ${q.size}x${q.size}, format info agrees`,
  );
}
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
