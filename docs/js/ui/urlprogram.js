// SPDX-License-Identifier: GPL-2.0-or-later
// このページの URL で指定したもの。プログラムの書き方は次のとおり（README.md の「URL でプログラムを指定する」）。
//   ?bas=URL ・ ?bin=URL ・ ?file=URL（拡張子と中身で判断）・ ?basic=ソース（URL エンコードした BASIC）・
//   ?z=圧縮したプログラム&n=名前（共有で作る。長ければ #z=）
//   &run=0 で読み込むだけ、&call=BA000 で BIN を CALL する番地、&reserve=1000 で機械語エリアの大きさ（どちらも 16 進）
import { tr } from "../lang.js";
import { TooLarge, readProgram, unpackProgram } from "../share.js";
import { brief, fileName, parseHex } from "./fields.js";
import { hideMessage, keepMessage, notify } from "./message.js";

/** このページの URL の問い合わせ（?bas= ・ ?rom= ・ ?view= など）。長いプログラムの z= は、# のあとにある。 */
export const params = new URLSearchParams(location.search);
const packed = new URLSearchParams(location.hash.slice(1)).get("z");
if (packed) params.set("z", packed);
window.addEventListener("hashchange", () => location.reload()); // # のあとだけが違う URL を開いた

/**
 * このページの URL で指定したプログラムを用意する（?z=・?basic=・?bas=・?bin=・?file=、と run=・call=・reserve=）。
 * @returns {Promise<{name: string, bytes: Uint8Array, url?: string, options: object} | {reserveOnly: true, options: object} | null>}
 *   プログラムとその options（run・call・reserve）。プログラムがなく reserve= だけなら reserveOnly。
 *   どちらもなければ null。
 * @throws {Error} call=・reserve= が読めない、z= を展開できない、URL のファイルを読めないとき。
 */
export async function programFromUrl() {
  const options = { run: params.get("run") !== "0", call: null, reserve: null };
  options.call = parseHex(params.get("call"), 0xfffff, "call=");
  // reserve= は機械語エリアの大きさ（16 進のバイト数。0 で返す）。
  options.reserve = parseHex(params.get("reserve"), 0x40000, "reserve=");
  const z = params.get("z");
  if (z) return { name: fileName(params.get("n"), "URL.BAS"), bytes: await unpackProgram(z), options };
  const basic = params.get("basic");
  if (basic) return { name: "URL.BAS", bytes: new TextEncoder().encode(basic), options };
  const url = params.get("bas") ?? params.get("bin") ?? params.get("file");
  if (!url) return options.reserve !== null ? { reserveOnly: true, options } : null;
  return { ...(await fetchProgram(url, params.has("bin"))), options };
}

/**
 * github.com のファイルの URL（…/raw/… ・ …/blob/…）を raw.githubusercontent.com の URL にする。
 * github.com の転送は別のサイトからの読み込みを許していないので、そのままでは読めない。
 * @param {URL} at ファイルの URL。
 * @returns {URL} raw.githubusercontent.com の URL。github.com のファイルの URL でなければ at のまま。
 */
function githubRaw(at) {
  if (at.hostname !== "github.com" && at.hostname !== "www.github.com") return at;
  const parts = at.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:raw|blob)\/(.+)$/);
  if (!parts) return at;
  const [, owner, repo, path] = parts;
  return new URL(`https://raw.githubusercontent.com/${owner}/${repo}/${path}`);
}

/** URL から読んだファイルの控えを入れる所と、残す数。 */
const CopyCache = "pokecome500 programs",
  CopyCount = 20;

/**
 * URL から読んだファイルの控えを、この端末に残す（オフラインのときに使う）。多くなれば古いものから消す。
 * @param {URL} at ファイルの URL。
 * @param {Uint8Array} bytes 中身。
 * @returns {Promise<void>}
 */
async function keepCopy(at, bytes) {
  const cache = await caches.open(CopyCache);
  await cache.delete(at); // 入れ直して、いちばん新しいものにする
  await cache.put(at, new Response(bytes));
  for (const old of (await cache.keys()).slice(0, -CopyCount)) await cache.delete(old);
}

/**
 * 残してある控えを読む。
 * @param {URL} at ファイルの URL。
 * @returns {Promise<Uint8Array | null>} 中身。控えがなければ null。
 */
async function readCopy(at) {
  const copy = await (await caches.open(CopyCache)).match(at);
  return copy ? new Uint8Array(await copy.arrayBuffer()) : null;
}

/**
 * URL のファイルを読む。つながらないときは、前に読んだときの控えがあればそれを使う。返す url は、このサイトの中なら相対パス。
 * @param {string} url ファイルの URL（このページからの相対でもよい。http・https だけ）。
 * @param {boolean} [bin=false] true なら、名前が .bin で終わらないとき .BIN を付ける（?bin= のとき）。
 * @returns {Promise<{name: string, bytes: Uint8Array, url: string}>} name：URL の最後の部分から作った名前、
 *   bytes：中身、url：共有に使う URL。
 * @throws {Error} URL として読めない、http・https でない、つながらない、サーバーがエラーを返した、1MB を超えるとき。
 */
export async function fetchProgram(url, bin = false) {
  let at;
  try {
    at = new URL(url, location.href);
  } catch {
    throw new Error(tr(`「${brief(url)}」は URL として読めません。`, `"${brief(url)}" is not a valid URL.`));
  }
  if (at.protocol !== "https:" && at.protocol !== "http:")
    throw new Error(
      tr(
        `「${brief(url)}」は読み込めません（http・https の URL だけ）。`,
        `Cannot load "${brief(url)}" (only http and https URLs).`,
      ),
    );
  at = githubRaw(at);
  notify(tr(`${at.href} を読み込んでいます…`, `Loading ${at.href}…`), false, true);
  keepMessage(); // 読み終わるまで出しておく
  let response = null, // つながらず、控えを使ったときは null のまま
    bytes;
  try {
    response = await fetch(at, { signal: AbortSignal.timeout(20000) });
    // サーバーのエラーの中身は読まない。中身のない返事では body が null になる。
    bytes = response.ok && response.body ? await readProgram(response.body) : new Uint8Array();
  } catch (e) {
    if (e instanceof TooLarge) throw e;
    response = null; // 途中で切れたときも、控えを使う
    bytes = await readCopy(at).catch(() => null);
    if (!bytes)
      throw new Error(
        tr(
          `${at.href} を読み込めません（ネットワークか、相手のサーバーが別のサイトからの読み込みを許していません）。`,
          `Could not load ${at.href} (a network problem, or that server does not allow loading from other sites).`,
        ),
      );
  }
  if (response && !response.ok)
    throw new Error(
      tr(`${at.href} を読み込めません（${response.status}）。`, `Could not load ${at.href} (${response.status}).`),
    );
  let last = at.pathname.split("/").pop();
  try {
    last = decodeURIComponent(last);
  } catch {} // % が 16 進の数に続かない名前は、そのまま使う
  let name = fileName(last, "PROGRAM");
  if (bin && !/\.bin$/i.test(name)) name += ".BIN";
  const site = new URL(".", location.href).href;
  const onThisSite = at.href.startsWith(site) && !at.search;
  if (response) {
    hideMessage();
    keepCopy(at, bytes).catch(console.warn); // 残せなくても、いまは使える
  } else
    notify(
      tr(
        "つながらないので、前に読み込んだときのファイルを使います。",
        "No connection, so the copy from the last time is used.",
      ),
    );
  return { name, bytes, url: onThisSite ? at.href.slice(site.length) : at.href };
}
