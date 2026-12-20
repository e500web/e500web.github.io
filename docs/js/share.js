// SPDX-License-Identifier: GPL-2.0-or-later
// 共有する URL：プログラムを圧縮して URL に入れる（?z= か #z=）、URL を組み立てる、is.gd で短くする。
// X への投稿：投稿画面の URL と、投稿に付ける QR コードの画像を作る。
import { tr } from "./lang.js";
import { drawQr } from "./qr.js";

/**
 * バイト列 → base64url（= なし）。
 * @param {Uint8Array} bytes 変換するバイト列。
 * @returns {string} base64url の文字列（+ は -、/ は _、末尾の = は付けない）。
 */
function toBase64Url(bytes) {
  // 一度に渡す引数が多すぎないよう、32KB ずつ文字にする。
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * base64url → バイト列。空白（改行など）は無視する。
 * @param {string} text base64url の文字列（= はあってもなくてもよい）。
 * @returns {Uint8Array} 元のバイト列。
 * @throws {DOMException} base64 として読めない文字があるとき（atob が投げる）。
 */
function fromBase64Url(text) {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** 読み込めるプログラムの大きさの上限（1MB と、BIN のヘッダーの 16 バイト）。 */
export const MaxProgramBytes = 0x100010;

/** プログラムが MaxProgramBytes を超えるときの例外。 */
export class TooLarge extends Error {
  constructor() {
    super(tr("1MB を超えるファイルは読み込めません。", "Files over 1MB cannot be loaded."));
  }
}

/**
 * stream を最後まで読む。大きすぎるものでメモリを使い切らないよう、MaxProgramBytes を超えたところで読むのをやめる。
 * @param {ReadableStream<Uint8Array>} stream 読む stream。
 * @returns {Promise<Uint8Array>} 読んだバイト列。
 * @throws {TooLarge} MaxProgramBytes を超えるとき。
 */
export async function readProgram(stream) {
  const reader = stream.getReader(),
    parts = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > MaxProgramBytes) {
      reader.cancel().catch(() => {});
      throw new TooLarge();
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/**
 * バイト列を圧縮・展開の stream に通す。
 * @param {Uint8Array} bytes 入れるバイト列。
 * @param {CompressionStream | DecompressionStream} stream 通す stream。
 * @returns {ReadableStream<Uint8Array>} 出てくるバイト列の stream。
 */
const through = (bytes, stream) => new Blob([bytes]).stream().pipeThrough(stream);

/**
 * プログラム（バイト列）を、URL に入れる文字列にする（deflate して base64url）。
 * @param {Uint8Array} bytes プログラムのファイルの中身。
 * @returns {Promise<string>} URL の z= に入れる文字列。
 */
export async function packProgram(bytes) {
  const packed = new Response(through(bytes, new CompressionStream("deflate-raw")));
  return toBase64Url(new Uint8Array(await packed.arrayBuffer()));
}

/**
 * packProgram の逆。
 * @param {string} text URL の z= の文字列。
 * @returns {Promise<Uint8Array>} 元のプログラムのバイト列。
 * @throws {Error} base64url として読めない、または展開できないとき（URL が途中で切れていないか、と知らせる文）。
 *   展開すると MaxProgramBytes を超えるとき（TooLarge）。
 */
export async function unpackProgram(text) {
  try {
    return await readProgram(through(fromBase64Url(text), new DecompressionStream("deflate-raw")));
  } catch (e) {
    if (e instanceof TooLarge) throw e;
    throw new Error(
      tr(
        "URL の z= のプログラムを読めません（URL が途中で切れていないか確かめてください）。",
        "Could not read the program in z= (check that the URL was not cut short).",
      ),
    );
  }
}

/**
 * これより長い URL では、z= を # のあとに置く（文字の数）。GitHub Pages は 8000 文字ほどを超える URL を断るが、
 * # のあとはサーバーに送られない。
 */
export const MaxQuery = 4000;
/** is.gd で短くできる URL の長さ（文字の数）。 */
export const MaxShorten = 5000;

/**
 * 共有する URL を作る。program は { name, bytes, url, options } または null。
 * url（別の場所にあるファイル）があればその URL を、なければ中身を圧縮して入れる。
 * reserve は機械語エリアの大きさ（バイト、null なら指定しない）。
 *
 * 付ける問い合わせ：bas= か bin=（名前が .bin で終わるとき）にファイルの URL、または z=（圧縮した中身。長ければ
 * # のあと）と n=（名前）。
 * call=（16 進、options.call が null でないとき）、run=0（options.run が偽のとき）、reserve=（16 進）、
 * view=（view が "" でないとき）。
 * @param {string} base このサイトの URL（問い合わせとハッシュは捨てる）。
 * @param {{name: string, bytes: Uint8Array, url: string | null, options?: {run?: boolean, call?: number | null}} | null} program
 *   共有するプログラム。null ならサイトを開くだけの URL。
 * @param {{view?: string, reserve?: number | null}} [options] view：開いたときの表示（"whole"・"split"・"screen"・"game"。"" なら指定しない）。reserve：機械語エリアの大きさ（バイト）。
 * @returns {Promise<string>} 共有する URL（/ と : はエンコードしないで残す）。
 */
export async function shareUrl(base, program, { view = "", reserve = null } = {}) {
  const url = new URL(base);
  url.search = "";
  url.hash = "";
  const query = url.searchParams;
  if (program) {
    if (program.url) query.set(/\.bin$/i.test(program.name) ? "bin" : "bas", program.url);
    else {
      query.set("z", await packProgram(program.bytes));
      query.set("n", program.name);
    }
    if (program.options?.call != null) query.set("call", program.options.call.toString(16).toUpperCase());
    if (program.options && !program.options.run) query.set("run", "0");
  }
  if (reserve !== null) query.set("reserve", reserve.toString(16).toUpperCase());
  if (view) query.set("view", view);
  if (url.href.length > MaxQuery && query.has("z")) {
    url.hash = "z=" + query.get("z");
    query.delete("z");
  }
  // 読みやすいように、URL の中で意味を持たない文字はそのままにする。
  return url.href.replace(/%2F/gi, "/").replace(/%3A/gi, ":");
}

/**
 * この PC か、家の中のネットワークでだけ開ける URL か（手元で動かしているとき）。ほかの人に渡しても開けない。
 * @param {string} url 調べる URL。
 * @returns {boolean}
 */
export function isLocalUrl(url) {
  return /^(localhost|.+\.localhost|127\.[\d.]+|\[::1\]|10\.[\d.]+|192\.168\.[\d.]+|172\.(1[6-9]|2\d|3[01])\.[\d.]+)$/.test(
    new URL(url).hostname,
  );
}

/**
 * is.gd で短い URL を作る（is.gd に URL を送る）。
 * @param {string} url 短くする URL（5000 文字まで）。
 * @returns {Promise<string>} is.gd の短い URL。
 * @throws {Error} 手元でだけ開ける URL のとき、url が 5000 文字を超えるとき、is.gd につながらないとき、is.gd が短い URL を返さないとき。
 */
export async function shorten(url) {
  if (isLocalUrl(url))
    throw new Error(
      tr(
        "手元で動かしているページの URL は、ほかの人が開けないので短くできません。公開したサイトで使ってください。",
        "This page runs on your own computer, so nobody else can open its URL. Use the published site instead.",
      ),
    );
  if (url.length > MaxShorten)
    throw new Error(
      tr(
        "URL が長すぎて短くできません（is.gd は 5000 文字まで）。",
        "The URL is too long to shorten (is.gd takes up to 5000 characters).",
      ),
    );
  let response;
  try {
    response = await fetch("https://is.gd/create.php?format=json&url=" + encodeURIComponent(url), {
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error(tr("is.gd につながりません。", "Could not connect to is.gd."));
  }
  const reply = await response.json().catch(() => ({}));
  if (!reply.shorturl?.startsWith?.("https://is.gd/")) {
    const reason = reply.errormessage ? tr(`（${reply.errormessage}）`, ` (${reply.errormessage})`) : "";
    throw new Error(tr(`is.gd で短くできませんでした${reason}。`, `is.gd could not shorten the URL${reason}.`));
  }
  return reply.shorturl;
}

/**
 * X の投稿画面を開く URL。X は、この URL では画像を受け取らない。
 * @param {string} text 投稿の文（投稿する前に書き換えられる）。
 * @param {string} url 投稿に入れる URL。
 * @returns {string} 投稿画面の URL。
 */
export function xPostUrl(text, url) {
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

/** 投稿に付ける画像の中の、液晶の絵の幅（ピクセル）。 */
export const CardLcdWidth = 1140;

/**
 * 投稿に付ける画像を作る（1200×675。X の一覧で端が切れない 16:9）。上に液晶の絵、その下の左に QR コード、右に名前と URL。
 * 液晶の絵がないときと、URL が長くて QR コードが細かくなりすぎるときは、QR コードを大きくして絵を入れない。
 * @param {{size: number, get: (x: number, y: number) => boolean}} qr encodeQr() の戻り値。
 * @param {string} name 大きく書く名前。幅に入らなければ縮める。
 * @param {string} url 下に書く URL。幅に入らないほど長ければ書かない。
 * @param {HTMLCanvasElement | null} lcd 液晶の絵（幅 CardLcdWidth）。
 * @returns {Promise<Blob>} PNG の画像。
 * @throws {Error} 画像にできないとき。
 */
export async function shareCard(qr, name, url, lcd) {
  const withLcd = lcd !== null && (qr.size + 8) * 4 <= 350; // 1 マスが 4 ピクセルより細かいと、スマホで読みにくい
  const area = withLcd ? { x: 30, y: 320, size: 350 } : { x: 30, y: 30, size: 615 };
  const code = document.createElement("canvas");
  drawQr(code, qr, area.size);
  const card = document.createElement("canvas");
  card.width = 1200;
  card.height = 675;
  const g = card.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, card.width, card.height);
  if (withLcd) g.drawImage(lcd, 30, 30);
  g.drawImage(code, area.x + ((area.size - code.width) >> 1), area.y + ((area.size - code.height) >> 1));
  // 文字は QR コードの右に置く（y は、絵を入れないときの位置から shift だけ下げる）
  const left = area.x + area.size + (withLcd ? 15 : 25),
    shift = withLcd ? 132 : 0,
    width = card.width - left - 40;
  const write = (text, y, size, weight, colour) => {
    g.font = `${weight} ${size}px system-ui, sans-serif`;
    g.fillStyle = colour;
    g.fillText(text, left, y + shift, width);
  };
  const product = "PokeComE500Web";
  write(name, 265, 56, "bold", "#1e2024");
  write(tr("PC-E500 Web エミュレータ", "PC-E500 Web Emulator"), 330, 36, "normal", "#1e2024");
  if (name !== product) write(product, 378, 36, "normal", "#1e2024");
  write(
    tr("QR コードを読むとブラウザで開きます", "Scan the QR code to open it in a browser"),
    433,
    26,
    "normal",
    "#5a6069",
  );
  if (url.length <= 40) write(url, 493, 30, "normal", "#2a6ab0");
  const blob = await new Promise(done => card.toBlob(done, "image/png"));
  if (!blob) throw new Error(tr("QR コードの画像を作れませんでした。", "Could not make the QR code picture."));
  return blob;
}
