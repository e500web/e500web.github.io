// SPDX-License-Identifier: GPL-2.0-or-later
// 「X で共有」：短縮 URL と画像を用意し、スマホでは共有メニューに渡し、PC では投稿の手順（dlgX）を出す。
import { tr } from "../lang.js";
import { isLocalUrl, shareCard, shorten, xPostUrl } from "../share.js";
import { $, chosen, onClick } from "./dom.js";
import { app } from "./machine.js";
import { shared, sharesFiles, showShare, urlQr } from "./sharewindow.js";

/**
 * X に投稿するもの（短縮 URL、文、液晶の絵と QR コードの画像）を用意する。短縮 URL がまだなら作り、ダイアログにも出す。
 * 短くできなければ、投稿画面に渡せる長さのときだけ元の URL を使う。
 * @returns {Promise<{text: string, url: string, image: Blob}>} 投稿するもの。
 * @throws {Error} 短くできず、元の URL が長すぎるか、手元でだけ開けるとき。待つ間に共有の設定が変わったとき。画像を作れないとき。
 */
async function prepareXPost() {
  const id = chosen("shareWhat");
  const basic = tr("BASIC プログラム", "BASIC program"), // 名前のないプログラム
    name = { last: app.lastProgram?.name, ram: basic, pasted: basic }[id];
  const before = shared.url;
  let url = before;
  if (!shared.short) {
    try {
      url = await shorten(before);
    } catch (e) {
      if (before.length > 2000 || isLocalUrl(before)) throw e;
    }
    if (shared.url !== before)
      throw new Error(
        tr(
          "共有の設定が変わったので、もう一度「X で共有」を押してください。",
          'The settings changed meanwhile. Press "Share on X" again.',
        ),
      );
    if (url !== before) showShare(url, true);
  }
  const text = name
    ? tr(
        `${name} を PC-E500 Web エミュレータ PokeComE500Web で実行します。`,
        `Running ${name === basic ? "a BASIC program" : name} on PokeComE500Web, the PC-E500 Web Emulator.`,
      )
    : tr(
        "ブラウザで動く PC-E500 Web エミュレータ PokeComE500Web です。",
        "PokeComE500Web, a PC-E500 emulator that runs in the browser.",
      );
  return { text, url, image: await shareCard(urlQr(url), name ?? "PokeComE500Web", url, shared.lcd) };
}

/**
 * スマホ：画像と文を共有メニューに渡す（X は利用者が選ぶ）。
 * @returns {Promise<string>} ダイアログに出す文。
 */
async function postByShareMenu() {
  const post = await prepareXPost();
  if (!$("dlgShare").open) return ""; // 待っている間に閉じた
  const files = [new File([post.image], "pc-e500-qr.png", { type: "image/png" })];
  try {
    // URL は文に入れる（画像と url を一緒に渡すと、url を捨てるアプリがある）。
    await navigator.share({ files, text: `${post.text}\n${post.url}` });
  } catch (e) {
    // 短縮 URL を待つ間に「押した直後」でなくなると断られる。次は短縮 URL ができているので、すぐに渡せる。
    if (e.name === "NotAllowedError")
      return tr("用意ができました。もう一度「X で共有」を押してください。", 'Ready. Press "Share on X" once more.');
    if (e.name !== "AbortError") throw e;
  }
  return "";
}

// ---- PC の手順 ---------------------------------------------------------------------------------
/** PC で X に投稿するもの（prepareXPost() の戻り値）。dlgX を出している間だけ使う。 */
let xPost = null;
/** 貼り付けのキー（画面に出す名前）。 */
const pasteKey = /Mac/.test(navigator.platform) ? "⌘V" : "Ctrl+V";

/**
 * PC：投稿に付ける画像の見本と、貼り付け方を出す（X の投稿画面は画像を受け取れず、貼り付けは利用者がするため）。
 * @returns {Promise<string>} 共有のダイアログに出す文（いつも空）。
 */
async function showXSteps() {
  xPost = await prepareXPost();
  if (!$("dlgShare").open) return ""; // 待っている間に閉じた
  URL.revokeObjectURL($("xImage").src);
  $("xImage").src = URL.createObjectURL(xPost.image);
  for (const el of document.querySelectorAll(".pasteKey")) el.textContent = pasteKey;
  $("xMsg").textContent = "";
  $("dlgX").showModal();
  $("xOpen").focus();
  return "";
}

onClick("xOpen", async () => {
  let copied = true;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": xPost.image })]);
  } catch {
    copied = false;
  }
  // 小さい窓で開く（この画面の手順が見えるように）。
  const opened = window.open(xPostUrl(xPost.text, xPost.url), "_blank", "width=620,height=720");
  if (opened) opened.opener = null;
  if (!opened)
    $("xMsg").textContent = tr(
      "X の画面を開けませんでした。このサイトのポップアップを許してから、もう一度押してください。",
      "Could not open X. Allow pop-ups for this site and press the button again.",
    );
  else if (copied)
    $("xMsg").textContent = tr(
      `画像をコピーしました。X の文の欄で ${pasteKey} を押してください。`,
      `Picture copied. Press ${pasteKey} in the text box on X.`,
    );
  else
    $("xMsg").textContent = tr(
      "画像をコピーできませんでした。上の画像を右クリックしてコピーし、X の文の欄に貼り付けてください。",
      "Could not copy the picture. Right-click the picture above to copy it, then paste it into the text box on X.",
    );
});

onClick("xClose", () => $("dlgX").close());

onClick("shareX", async () => {
  $("shareX").disabled = true;
  $("shareMsg").textContent = tr(
    "短縮 URL と QR コードの画像を用意しています…",
    "Making the short URL and the QR code picture…",
  );
  try {
    $("shareMsg").textContent = await (sharesFiles() ? postByShareMenu() : showXSteps());
  } catch (err) {
    $("shareMsg").textContent = err.message;
  }
  $("shareX").disabled = false;
});
