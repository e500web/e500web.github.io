// SPDX-License-Identifier: GPL-2.0-or-later
// 表示の言語（日本語・英語）。どちらにするかは index.html の初めのスクリプトが決め、<html lang> に入れる。
// index.html の文は lang="ja" と lang="en" の両方を書いておき、css/style.css が片方を隠す。
// 両方を書けないもの（option の文字や title などの属性）は、英語を data-en・data-en-title などに書く。

/** 英語を data-en-〜 に書ける属性。 */
const Attributes = ["title", "aria-label", "alt", "content"];

/**
 * いまの言語。ページのないところ（Node の試験）では日本語。
 * @returns {"ja" | "en"}
 */
export function language() {
  return typeof document !== "undefined" && document.documentElement.lang === "en" ? "en" : "ja";
}

/**
 * いまの言語の文を選ぶ。
 * @param {string} ja 日本語の文。
 * @param {string} en 英語の文。
 * @returns {string} ja か en。
 */
export const tr = (ja, en) => (language() === "en" ? en : ja);

/** data-en・data-en-〜 のある要素を、いまの言語にする（元の日本語は data-ja・data-ja-〜 に取っておく）。 */
export function applyLanguage() {
  for (const el of document.querySelectorAll("[data-en]")) {
    el.dataset.ja ??= el.textContent;
    el.textContent = tr(el.dataset.ja, el.dataset.en);
  }
  for (const name of Attributes)
    for (const el of document.querySelectorAll(`[data-en-${name}]`)) {
      if (!el.hasAttribute(`data-ja-${name}`)) el.setAttribute(`data-ja-${name}`, el.getAttribute(name));
      el.setAttribute(name, el.getAttribute(`data-${language()}-${name}`));
    }
}

/**
 * 言語を変えて、次に開いたときのために覚える。
 * @param {string} lang "ja" か "en"。
 */
export function setLanguage(lang) {
  document.documentElement.lang = lang;
  try {
    localStorage.setItem("lang", lang); // index.html の初めのスクリプトが読む
  } catch {} // 保存できなくても、いまの表示は変わる
  applyLanguage();
}
