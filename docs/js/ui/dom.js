// SPDX-License-Identifier: GPL-2.0-or-later
// ページの部品を扱う小さな道具。

/**
 * id の要素を取る。
 * @param {string} id 要素の id。
 * @returns {HTMLElement | null}
 */
export const $ = id => document.getElementById(id);

/**
 * ボタンを押したときにすることを決める。form の中のボタンでも、送信（ダイアログを閉じる）はしない。
 * @param {string} id ボタンの id。
 * @param {() => unknown} action すること。
 */
export const onClick = (id, action) =>
  $(id).addEventListener("click", e => {
    e.preventDefault();
    action();
  });

/**
 * ラジオボタンのうち、選んでいるもの。
 * @param {string} name ラジオボタンの name。
 * @returns {string | undefined} 選んでいるものの value。1 つもなければ undefined。
 */
export const chosen = name => document.querySelector(`input[name=${name}]:checked`)?.value;

/**
 * ファイルをこの端末にダウンロードする。
 * @param {string} name ファイルの名前。
 * @param {Uint8Array} bytes 中身。
 */
export function download(name, bytes) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000); // 保存し終わるまで残す
}
