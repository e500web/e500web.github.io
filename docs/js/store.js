// SPDX-License-Identifier: GPL-2.0-or-later
// この端末のブラウザの中だけに保存する（IndexedDB）。ROM も状態も、どこにも送らない。
const DbName = "pc-e500-web",
  Store = "kv";
let opening = null;

/**
 * データベース。初めて呼んだときに IndexedDB の "pc-e500-web"（版 1、オブジェクトストア "kv"）を開き、
 * それからは同じ Promise を返す。開けなかったときと、ブラウザに閉じられたあとは、次に呼んだときに開き直す。
 * @returns {Promise<IDBDatabase>} 開いたデータベース。開けなければ reject する。
 */
function db() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(Store);
    request.onsuccess = () => {
      request.result.onclose = () => (opening = null);
      resolve(request.result);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

/**
 * use(store) を1つのトランザクションで行い、終わったらその要求の結果を返す。
 * @param {IDBTransactionMode} mode "readonly" か "readwrite"。
 * @param {(store: IDBObjectStore) => IDBRequest | undefined} use ストアに要求を出す関数。
 * @returns {Promise<any>} トランザクションが終わったときの、use が返した要求の result
 *   （use が要求を返さなければ undefined）。トランザクションが失敗したら reject する。
 */
async function transact(mode, use) {
  let transaction;
  try {
    transaction = (await db()).transaction(Store, mode);
  } catch (e) {
    if (e.name !== "InvalidStateError") throw e;
    opening = null; // 知らないうちに接続が閉じていた。開き直して、もう一度だけ試す
    transaction = (await db()).transaction(Store, mode);
  }
  return new Promise((resolve, reject) => {
    const store = transaction.objectStore(Store);
    const request = use(store);
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error); // 空きがないときは abort だけが来る
    // すぐに書き終えさせる（待つと、ページを離れるときに捨てられる）。
    if (mode === "readwrite") transaction.commit?.();
  });
}

/**
 * key に保存した値を読む。読めなかったときは reject する（「ない」と取り違えると困るときに使う）。
 * @param {string} key 名前。
 * @returns {Promise<any>} 保存した値。なければ undefined。
 */
export const read = key => transact("readonly", s => s.get(key));

/**
 * key に保存した値を読む。
 * @param {string} key 名前（"romChoice"・"ownRom"・"viewMode"・"volume"・"muted"・"state:…" など）。
 * @returns {Promise<any>} 保存した値。ないとき、読めなかったときは undefined（reject しない）。
 */
export const get = key => read(key).catch(() => undefined);

/**
 * いくつかの値を、まとめて保存する（前の値は置き換える）。すべて保存するか、どれも変えないかのどちらかになる。
 * @param {[string, any][]} values 名前と値の組（値は Uint8Array、ArrayBuffer、オブジェクトなど）。undefined なら消す。
 * @returns {Promise<boolean>} 保存できたら true。できなければ、コンソールに出して false（reject しない）。
 */
export async function setAll(values) {
  try {
    await transact("readwrite", s => {
      for (const [key, value] of values)
        if (value === undefined) s.delete(key);
        else s.put(value, key);
    });
    return true;
  } catch (e) {
    console.warn(e);
    return false;
  }
}

/**
 * key に value を保存する（前の値は置き換える）。
 * @param {string} key 名前。
 * @param {any} value 保存する値（setAll() と同じ）。
 * @returns {Promise<boolean>} 保存できたら true。
 */
export const set = (key, value) => setAll([[key, value]]);

/**
 * key の値を消す。
 * @param {string} key 名前。
 * @returns {Promise<boolean>} 消せたら true。
 */
export const remove = key => setAll([[key, undefined]]);

/**
 * 名前が prefix で始まるものを、すべて読む。
 * @param {string} prefix 名前の始まり（"disk:" など）。
 * @returns {Promise<[string, any][]>} prefix を除いた名前と値の組。読めなかったときは reject する。
 */
export async function entries(prefix) {
  const range = IDBKeyRange.bound(prefix, prefix + "\uffff"),
    found = {};
  // 名前と値を同じトランザクションで読む（間でほかのタブが消しても、組がずれない）。どちらも名前の順に並ぶ。
  await transact("readonly", s => {
    found.keys = s.getAllKeys(range);
    found.values = s.getAll(range);
  });
  return found.keys.result.map((key, i) => [key.slice(prefix.length), found.values.result[i]]);
}

/**
 * ROM の名札（FNV-1a、16 進 8 桁）。状態をどの ROM のものか分けるのに使う。
 * @param {Uint8Array} bytes ROM のイメージ全体。
 * @returns {string} 32 ビットの FNV-1a を小文字の 16 進 8 桁にしたもの。
 */
export function romTag(bytes) {
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 16777619) >>> 0;
  return hash.toString(16).padStart(8, "0");
}
