// SPDX-License-Identifier: GPL-2.0-or-later
// QR コード（JIS X 0510 / ISO/IEC 18004）を作る。8 ビットバイトのモードだけ、型番 1〜40、
// 誤り訂正 L・M・Q・H。マスクは 8 通りを試して失点のいちばん少ないものを選ぶ。

/** 誤り訂正のレベル → 下の表（EccPerBlock・Blocks）の行の番号。 */
const Ecc = { L: 0, M: 1, Q: 2, H: 3 };
/** 誤り訂正のレベル → 形式情報に入れる 2 ビットの値（L 01、M 00、Q 11、H 10）。 */
const FormatBits = { L: 1, M: 0, Q: 3, H: 2 };
// [誤り訂正][型番] のブロックあたりの誤り訂正コード語数と、ブロック数（表 9）。
const EccPerBlock = [
  [
    -1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  [
    -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  ],
  [
    -1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  [
    -1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
];
const Blocks = [
  [
    -1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19,
    19, 20, 21, 22, 24, 25,
  ],
  [
    -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31,
    33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
  [
    -1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43,
    45, 48, 51, 53, 56, 59, 62, 65, 68,
  ],
  [
    -1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48,
    51, 54, 57, 60, 63, 66, 70, 74, 77, 81,
  ],
];

/**
 * 型番 v の、機能パターンを除いたモジュール数（データと誤り訂正に使えるビット数）。
 * @param {number} v 型番（1〜40）。
 * @returns {number} モジュール数（8 で割り切れないときの余りは剰余ビット）。
 */
function rawModules(v) {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}
/**
 * 型番 v・誤り訂正 e で入るデータコード語の数（全コード語から誤り訂正コード語を引いたもの）。
 * @param {number} v 型番（1〜40）。
 * @param {number} e 誤り訂正の番号（Ecc の値）。
 * @returns {number} バイト数。
 */
const dataCodewords = (v, e) => Math.floor(rawModules(v) / 8) - EccPerBlock[e][v] * Blocks[e][v];

// GF(256)（既約多項式 0x11D）の掛け算。
/**
 * @param {number} x 0〜255。
 * @param {number} y 0〜255。
 * @returns {number} 積（0〜255）。
 */
function mul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}
/**
 * リード・ソロモン符号の生成多項式（根は 2⁰〜2^(degree−1)）の係数を作る。
 * @param {number} degree 次数（＝ブロックあたりの誤り訂正コード語の数）。
 * @returns {number[]} 最高次の 1 を除いた係数 degree 個（高い次数から）。
 */
function rsDivisor(degree) {
  const r = new Array(degree).fill(0);
  r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < r.length; j++) {
      r[j] = mul(r[j], root);
      if (j + 1 < r.length) r[j] ^= r[j + 1];
    }
    root = mul(root, 0x02);
  }
  return r;
}
/**
 * データを生成多項式で割った余り（誤り訂正コード語）を求める。
 * @param {number[]} data 1 ブロックのデータコード語。
 * @param {number[]} divisor rsDivisor() の係数。
 * @returns {number[]} 誤り訂正コード語（divisor と同じ数）。
 */
function rsRemainder(data, divisor) {
  const r = divisor.map(() => 0);
  for (const b of data) {
    const f = b ^ r.shift();
    r.push(0);
    divisor.forEach((c, i) => {
      r[i] ^= mul(c, f);
    });
  }
  return r;
}

/**
 * 位置合わせパターンの中心の座標（型番 v）。
 * @param {number} v 型番（1〜40）。
 * @returns {number[]} 横と縦に共通の座標の並び（小さい順、最初は 6）。型番 1 は空。
 */
function alignment(v) {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2,
    step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
  const r = [6];
  for (let p = v * 4 + 10; r.length < n; p -= step) r.splice(1, 0, p);
  return r;
}

/**
 * bytes（Uint8Array）を QR コードにする。ecc は "L"・"M"・"Q"・"H"（入る範囲で型番の小さいもの）。
 * 返すのは { size, get(x, y) }。入りきらなければ null。
 * @param {Uint8Array} bytes 入れるデータ（8 ビットバイトのモードで入れる）。
 * @param {"L" | "M" | "Q" | "H"} [ecc="M"] 誤り訂正のレベル。
 * @returns {{size: number, version: number, get: (x: number, y: number) => boolean} | null}
 *   size：1 辺のモジュール数（型番×4＋17、余白は含まない）。version：型番（1〜40）。
 *   get(x, y)：そのモジュールが暗（黒）なら true。型番 40 にも入りきらなければ null。
 */
export function encodeQr(bytes, ecc = "M") {
  const e = Ecc[ecc];
  let v = 1;
  for (; v <= 40; v++) {
    const bits = 4 + (v < 10 ? 8 : 16) + bytes.length * 8;
    if (bits <= dataCodewords(v, e) * 8) break;
  }
  if (v > 40) return null;
  const codewords = withEcc(dataBytes(bytes, v, e), v, e);
  const size = v * 4 + 17;
  const base = new Uint8Array(size * size),
    fixed = new Uint8Array(size * size);
  drawFunctionPatterns(base, fixed, size, v);
  placeData(base, fixed, size, codewords);
  if (v >= 7) drawVersion(base, size, v);
  const best = bestMask(base, fixed, size, FormatBits[ecc]);
  return { size, version: v, get: (x, y) => best[y * size + x] === 1 };
}

/**
 * データのビット列：モード（0100）、文字数、データ、終端、0 埋め、埋め草コード語。バイトの並びにして返す。
 * @param {Uint8Array} bytes 入れるデータ（型番 v に入りきる長さであること）。
 * @param {number} v 型番（1〜40。文字数は 9 までは 8 ビット、10 からは 16 ビット）。
 * @param {number} e 誤り訂正の番号（Ecc の値）。
 * @returns {number[]} データコード語（dataCodewords(v, e) バイト）。
 */
function dataBytes(bytes, v, e) {
  const bits = [];
  const put = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const capacity = dataCodewords(v, e) * 8;
  put(0, Math.min(4, capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    data.push(b);
  }
  return data;
}

/**
 * ブロックに分けて誤り訂正コード語を付け、交互に並べる。
 * @param {number[]} data データコード語（dataBytes() の戻り値）。
 * @param {number} v 型番（1〜40）。
 * @param {number} e 誤り訂正の番号（Ecc の値）。
 * @returns {number[]} シンボルに置く順のコード語（データのあとに誤り訂正）。
 */
function withEcc(data, v, e) {
  const nBlocks = Blocks[e][v],
    eccLen = EccPerBlock[e][v],
    raw = Math.floor(rawModules(v) / 8);
  const shortBlocks = nBlocks - (raw % nBlocks),
    shortLen = Math.floor(raw / nBlocks);
  const divisor = rsDivisor(eccLen),
    blocks = [];
  for (let i = 0, k = 0; i < nBlocks; i++) {
    const len = shortLen - eccLen + (i < shortBlocks ? 0 : 1);
    const d = data.slice(k, k + len);
    k += len;
    blocks.push({ d, ecc: rsRemainder(d, divisor) });
  }
  const codewords = [];
  for (let i = 0; i <= shortLen - eccLen; i++) for (const b of blocks) if (i < b.d.length) codewords.push(b.d[i]);
  for (let i = 0; i < eccLen; i++) for (const b of blocks) codewords.push(b.ecc[i]);
  return codewords;
}

/**
 * 機能パターンを base に描き、その場所を fixed に印す（形式情報と型番情報の場所は空けて取っておく）。
 * @param {Uint8Array} base モジュール（size×size、1 が暗）。
 * @param {Uint8Array} fixed 機能パターンの場所の印（size×size、1 ならデータを置かない）。
 * @param {number} size 1 辺のモジュール数。
 * @param {number} v 型番（1〜40）。
 */
function drawFunctionPatterns(base, fixed, size, v) {
  const set = (x, y, on) => {
    base[y * size + x] = on ? 1 : 0;
    fixed[y * size + x] = 1;
  };
  // 位置検出パターン（と分離パターン）。
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx,
          y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, d !== 2 && d !== 4);
      }
  // タイミングパターン。
  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // 位置合わせパターン（位置検出パターンと重なる 3 つは除く）。
  const al = alignment(v);
  const last = al.length - 1;
  for (let i = 0; i < al.length; i++)
    for (let j = 0; j < al.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  // 形式情報と型番情報の場所を先に取っておく（あとで書く）。
  const formatAt = [];
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      formatAt.push([8, i], [i, 8]);
    }
  }
  for (let i = 0; i < 8; i++) formatAt.push([size - 1 - i, 8], [8, size - 1 - i]);
  for (const [x, y] of formatAt) set(x, y, false);
  set(8, size - 8, true); // 暗モジュール
  if (v >= 7)
    for (let i = 0; i < 18; i++) {
      set(size - 11 + (i % 3), Math.floor(i / 3), false);
      set(Math.floor(i / 3), size - 11 + (i % 3), false);
    }
}

/**
 * データを右下から 2 列ずつ上下に折り返して置く。fixed の場所は飛ばす。コード語が尽きたあとの剰余ビットは 0 のまま。
 * @param {Uint8Array} base モジュール（size×size）。ここに書く。
 * @param {Uint8Array} fixed 機能パターンの場所の印。
 * @param {number} size 1 辺のモジュール数。
 * @param {number[]} codewords 置くコード語（withEcc() の戻り値）。
 */
function placeData(base, fixed, size, codewords) {
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++)
      for (let j = 0; j < 2; j++) {
        const x = right - j,
          upward = ((right + 1) & 2) === 0,
          y = upward ? size - 1 - vert : vert;
        if (fixed[y * size + x]) continue;
        if (bit < codewords.length * 8) base[y * size + x] = (codewords[bit >>> 3] >>> (7 - (bit & 7))) & 1;
        bit++;
      }
  }
}

// 形式情報（誤り訂正とマスク、BCH(15,5)）と型番情報（BCH(18,6)）。
/**
 * 形式情報を m に書く（formatBits は誤り訂正の 2 ビット）。2 か所に同じものを書き、暗モジュールも書く。
 * @param {Uint8Array} m モジュール（size×size）。
 * @param {number} size 1 辺のモジュール数。
 * @param {number} formatBits 誤り訂正の 2 ビット（FormatBits の値）。
 * @param {number} mask マスクの番号（0〜7）。
 */
function drawFormat(m, size, formatBits, mask) {
  const d = (formatBits << 3) | mask;
  let r = d;
  for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
  const f = ((d << 10) | r) ^ 0x5412;
  const b = i => (f >>> i) & 1;
  for (let i = 0; i <= 5; i++) m[i * size + 8] = b(i);
  m[7 * size + 8] = b(6);
  m[8 * size + 8] = b(7);
  m[8 * size + 7] = b(8);
  for (let i = 9; i < 15; i++) m[8 * size + 14 - i] = b(i);
  for (let i = 0; i < 8; i++) m[8 * size + size - 1 - i] = b(i);
  for (let i = 8; i < 15; i++) m[(size - 15 + i) * size + 8] = b(i);
  m[(size - 8) * size + 8] = 1;
}
/**
 * 型番情報（型番 7 から）を base に書く。右上と左下の 2 か所に同じものを書く。
 * @param {Uint8Array} base モジュール（size×size）。
 * @param {number} size 1 辺のモジュール数。
 * @param {number} v 型番（7〜40。6 以下では呼ばない）。
 */
function drawVersion(base, size, v) {
  let r = v;
  for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
  const f = (v << 12) | r;
  for (let i = 0; i < 18; i++) {
    const b = (f >>> i) & 1,
      a = size - 11 + (i % 3),
      c = Math.floor(i / 3);
    base[c * size + a] = b;
    base[a * size + c] = b;
  }
}

/** マスク 0〜7 の条件：(x, y)（x は列、y は行）のモジュールを反転するなら true。 */
const Masks = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
/**
 * 8 通りのマスクを掛けて形式情報を書き、失点のいちばん少ないものを返す。
 * @param {Uint8Array} base マスクを掛ける前のモジュール（変えない）。
 * @param {Uint8Array} fixed 機能パターンの場所の印（ここにはマスクを掛けない）。
 * @param {number} size 1 辺のモジュール数。
 * @param {number} formatBits 誤り訂正の 2 ビット（FormatBits の値）。
 * @returns {Uint8Array} マスクと形式情報を書いたモジュール（size×size、1 が暗）。
 */
function bestMask(base, fixed, size, formatBits) {
  let best = null,
    bestScore = Infinity;
  for (let k = 0; k < 8; k++) {
    const m = base.slice();
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) if (!fixed[y * size + x] && Masks[k](x, y)) m[y * size + x] ^= 1;
    drawFormat(m, size, formatBits, k);
    const s = penalty(m, size);
    if (s < bestScore) {
      bestScore = s;
      best = m;
    }
  }
  return best;
}

/**
 * マスクの失点（同色の連続、2×2 の塊、位置検出パターンに似た並び、暗の割合）。
 * @param {Uint8Array} m モジュール（size×size）。
 * @param {number} size 1 辺のモジュール数。
 * @returns {number} 失点（小さいほどよい）。
 */
function penalty(m, size) {
  let score = 0,
    dark = 0;
  const line = get => {
    let run = 0,
      color = -1;
    const runs = [];
    for (let i = 0; i < size; i++) {
      const c = get(i);
      if (c === color) run++;
      else {
        if (run) runs.push([color, run]);
        color = c;
        run = 1;
      }
    }
    runs.push([color, run]);
    for (const [, r] of runs) if (r >= 5) score += r - 2;
    // 1:1:3:1:1 の並びで、どちらかの側に 4 つ以上の明がある。
    for (let i = 0; i + 4 < runs.length; i++) {
      if (runs[i + 2][0] !== 1) continue;
      const u = runs[i + 1][1];
      if (runs[i][1] !== u || runs[i + 2][1] !== 3 * u || runs[i + 3][1] !== u || runs[i + 4][1] !== u) continue;
      const before = i > 0 ? runs[i - 1][1] : 4,
        after = i + 5 < runs.length ? runs[i + 5][1] : 4;
      if (
        ((i === 0 || runs[i - 1][0] === 0) && before >= 4 * u) ||
        ((i + 5 >= runs.length || runs[i + 5][0] === 0) && after >= 4 * u)
      )
        score += 40;
    }
  };
  for (let y = 0; y < size; y++) line(x => m[y * size + x]);
  for (let x = 0; x < size; x++) line(y => m[y * size + x]);
  for (let y = 0; y < size - 1; y++)
    for (let x = 0; x < size - 1; x++) {
      const c = m[y * size + x];
      if (c === m[y * size + x + 1] && c === m[(y + 1) * size + x] && c === m[(y + 1) * size + x + 1]) score += 3;
    }
  for (let i = 0; i < m.length; i++) dark += m[i];
  score += Math.floor(Math.abs(dark * 20 - m.length * 10) / m.length) * 10;
  return score;
}

/**
 * QR コードを canvas に描く（周りに 4 モジュールの余白）。
 * 1 モジュールを整数のピクセルにするので、canvas は px 以下の大きさになる（1 モジュール 1 ピクセルより小さくはしない）。
 * @param {HTMLCanvasElement} canvas 描く先。幅と高さを決め直す。
 * @param {{size: number, get: (x: number, y: number) => boolean}} qr encodeQr() の戻り値。
 * @param {number} px 描きたい大きさ（ピクセル、余白を含む 1 辺）。
 */
export function drawQr(canvas, qr, px) {
  const n = qr.size + 8;
  const cell = Math.max(1, Math.floor(px / n));
  canvas.width = canvas.height = cell * n;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = "#000";
  for (let y = 0; y < qr.size; y++)
    for (let x = 0; x < qr.size; x++) if (qr.get(x, y)) g.fillRect((x + 4) * cell, (y + 4) * cell, cell, cell);
}
