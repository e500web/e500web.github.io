// SPDX-License-Identifier: GPL-2.0-or-later
// 「URL・QR コードで共有」の画面（dlgShare）。X に投稿するところは xwindow.js にある。
import { machineCodeArea, savedBasic } from "../basicram.js";
import { readHeader } from "../bin.js";
import { hex5 } from "../core.js";
import { tr } from "../lang.js";
import { drawQr, encodeQr } from "../qr.js";
import { CardLcdWidth, MaxShorten, shareUrl, shorten } from "../share.js";
import { $, chosen, onClick } from "./dom.js";
import { areaNowText, parseHex } from "./fields.js";
import { app, runner, screen } from "./machine.js";

/** 共有できるもの（listShareChoices() の戻り値）。 */
let shareChoices = [];
/** updateShare() を呼んだ回数（長いプログラムを圧縮している間に、次の変更が来ることがある）。 */
let shareTurn = 0;

/** いま画面に出しているもの。 */
export const shared = {
  /** 共有する URL。 */
  url: "",
  /** それが短縮 URL か。 */
  short: false,
  /** 「共有」を押したときの液晶の絵（X に投稿する画像に入れる）。 */
  lcd: null,
};

/**
 * 共有できるもの：貼り付けたソース、最後に読み込んだプログラム、RAM にある BASIC のプログラム、このサイトだけ。
 * @param {object | null} pasted 「プログラムを読み込む」の画面に貼り付けたソース（なければ null）。
 * @returns {{id: string, label: string, program: object | null}[]} id は "pasted"・"last"・"ram"・"none"。program は
 *   share.js の shareUrl() に渡すもの（"none" は null）。"none" はいつも最後にある。
 */
function listShareChoices(pasted) {
  const choices = [];
  if (pasted)
    choices.push({
      id: "pasted",
      label: tr(`貼り付けたソース（${pasted.bytes.length}バイト）`, `The pasted source (${pasted.bytes.length} bytes)`),
      program: pasted,
    });
  if (app.lastProgram) {
    const withUrl = app.lastProgram.url ? tr("・ファイルの URL を入れます", ", by the URL of the file") : "";
    choices.push({
      id: "last",
      label: tr(
        `最後に読み込んだプログラム（${app.lastProgram.name}${withUrl}）`,
        `The program loaded last (${app.lastProgram.name}${withUrl})`,
      ),
      program: app.lastProgram,
    });
  }
  let ram = null;
  try {
    ram = app.core && savedBasic(app.core);
  } catch {}
  if (ram)
    choices.push({
      id: "ram",
      label: tr(
        `いま本体の RAM にある BASIC のプログラム（${ram.length}バイト）`,
        `The BASIC program in RAM now (${ram.length} bytes)`,
      ),
      program: { name: "RAM.BAS", bytes: ram, url: null, options: { run: true, call: null } },
    });
  choices.push({
    id: "none",
    label: tr("プログラムなし（このサイトを開くだけ）", "No program (just open this site)"),
    program: null,
  });
  return choices;
}

/**
 * 共有するものを選ぶラジオボタン（first なら選んだ状態で出す）。選ぶと、URL を作り直す。
 * @param {{id: string, label: string, program: object | null}} choice listShareChoices() の要素。
 * @param {boolean} first 選んだ状態にするか。
 * @returns {HTMLLabelElement} ラジオボタンと説明を入れた label。
 */
function shareChoiceRadio(choice, first) {
  const label = document.createElement("label"),
    radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "shareWhat";
  radio.value = choice.id;
  radio.checked = first;
  radio.addEventListener("change", () => {
    $("shareRun").checked = choice.program?.options?.run ?? true;
    shareChosen(choice);
    updateShare();
  });
  label.append(radio, " " + choice.label);
  return label;
}

/**
 * 共有の画面を開く。
 * @param {{name: string, bytes: Uint8Array, url: null, options: {run: boolean, call: null}} | null} [pasted]
 *   貼り付けたソースを共有するときの、そのプログラム。
 */
export function openShare(pasted = null) {
  // 貼り付けただけのソースは、まだ動いていない。いまの画面はそのプログラムのものではないので、絵を付けない
  shared.lcd = !pasted && app.core ? screen.lcdPicture(CardLcdWidth) : null;
  shareChoices = listShareChoices(pasted);
  $("shareWhat").replaceChildren(...shareChoices.map((c, i) => shareChoiceRadio(c, i === 0)));
  const firstOptions = shareChoices[0].program?.options;
  $("shareRun").checked = firstOptions?.run ?? true;
  // 初めは、いまの表示と同じにする（「自動」なら、いま選ばれている全体か 2 段）。
  $("shareView").value = $("viewMode").value === "auto" ? screen.mode : $("viewMode").value;
  // 機械語エリア：いまの大きさを書いておく（確保するかどうかは選ぶ）。
  const area = app.core && machineCodeArea(app.core);
  $("shareAreaNow").textContent = areaNowText(area);
  $("shareReserve").checked = firstOptions?.reserve != null;
  const reserveSize = firstOptions?.reserve ?? (area?.size || 0x1000);
  $("shareReserveSize").value = reserveSize.toString(16).toUpperCase();
  shareChosen(shareChoices[0]);
  $("shareMsg").textContent = "";
  $("shareSend").hidden = !navigator.share;
  $("shareXNote").textContent = sharesFiles()
    ? tr(
        "「X で共有」を押したら、出てきた一覧で X を選んでください。",
        'After "Share on X", choose X in the list that appears.',
      )
    : "";
  $("dlgShare").showModal();
  updateShare();
}

onClick("btnShare", () => openShare());

/**
 * 共有するものを選んだとき：CALL する番地の欄（BIN のときだけ）を用意する。
 * @param {{id: string, program: object | null} | undefined} choice 選んだもの。
 */
function shareChosen(choice) {
  const program = choice?.program,
    header = program && readHeader(program.bytes);
  $("shareCall").disabled = !header;
  if (!header) {
    $("shareCall").value = "";
    $("shareCall").placeholder = tr("BIN のときだけ", "BIN only");
    $("shareCallNote").textContent = "";
    return;
  }
  // 空欄なら自動（ファイルの実行アドレス、BASIC の CALL、BIN の先頭の順）。読み込んだときに CALL した番地を見せる。
  const calledOnLoad = choice.id === "last" && runner.ctx.entry != null;
  const auto = calledOnLoad ? runner.ctx.entry : (header.exec ?? header.start);
  $("shareCall").value = program.options?.call != null ? hex5(program.options.call) : "";
  $("shareCall").placeholder = tr(`自動（${hex5(auto)}）`, `Auto (${hex5(auto)})`);
  const range = `${hex5(header.start)}〜${hex5(header.start + header.length - 1)}`;
  $("shareCallNote").textContent = tr(`BIN の範囲：${range}`, `This BIN loads at ${range}.`);
}

/** 共有する URL を使うボタン。 */
const ShareButtons = ["shareCopy", "shareShort", "shareX", "shareSend"];

/**
 * 共有のダイアログの選択と欄から、共有する URL を作り直して出す。欄の値が読めないときは、その文を出して URL は変えない。
 * @returns {Promise<void>}
 */
async function updateShare() {
  const turn = ++shareTurn;
  const what = chosen("shareWhat"),
    choice = shareChoices.find(c => c.id === what);
  const run = $("shareRun").checked;
  $("shareRun").disabled = !choice?.program;
  $("shareReserveSize").disabled = !$("shareReserve").checked;
  let url;
  try {
    const call = $("shareCall").disabled
      ? null
      : parseHex($("shareCall").value, 0xfffff, tr("CALL する番地", "CALL address"));
    const reserve = $("shareReserve").checked
      ? (parseHex($("shareReserveSize").value, 0x40000, tr("機械語エリアの大きさ", "Size of the machine-code area")) ??
        0)
      : null;
    const program = choice?.program ? { ...choice.program, options: { ...choice.program.options, run, call } } : null;
    const base = new URL(".", location.href).href;
    url = await shareUrl(base, program, { view: $("shareView").value, reserve });
    if (turn !== shareTurn) return;
    $("shareMsg").textContent = "";
  } catch (e) {
    if (turn !== shareTurn) return;
    $("shareMsg").textContent = e.message;
    for (const button of ShareButtons) $(button).disabled = true; // 前の URL を渡さない
    return;
  }
  for (const button of ShareButtons) $(button).disabled = false;
  showShare(url, false);
}

/**
 * URL の QR コードを作る。誤り訂正 M で、入らなければ L にする。
 * @param {string} url QR コードにする URL。
 * @returns {object | null} encodeQr() の戻り値。L でも入らなければ null。
 */
export function urlQr(url) {
  const bytes = new TextEncoder().encode(url);
  return encodeQr(bytes, "M") ?? encodeQr(bytes, "L");
}

/**
 * 共有する URL を出し、QR コードを描く。QR コードに入らなければ隠し、短くできる長さなら短縮 URL を勧める。
 * @param {string} url 出す URL。
 * @param {boolean} short 短縮 URL か（true なら「短縮 URL を作る」を押せなくする）。
 */
export function showShare(url, short) {
  shared.url = url;
  shared.short = short;
  $("shareUrl").value = url;
  $("shareInfo").textContent =
    tr(`${url.length}文字`, `${url.length} characters`) + (short ? tr("（短縮 URL）", " (short URL)") : "");
  $("shareShort").disabled = short || url.length > MaxShorten;
  const qr = urlQr(url);
  const canvas = $("shareQr");
  if (qr) {
    drawQr(canvas, qr, 520);
    canvas.hidden = false;
    $("shareQrNote").textContent =
      qr.size > 77
        ? tr("読み取れないときは、短縮 URL を作ってください。", "If it does not scan, make a short URL.")
        : "";
  } else {
    canvas.hidden = true;
    $("shareQrNote").textContent =
      url.length > MaxShorten
        ? tr("長すぎて、QR コードにも短縮 URL にもできません。", "Too long for a QR code and for a short URL.")
        : tr(
            "長すぎるので、QR コードにするには短縮 URL を作ってください。",
            "Too long for a QR code. Make a short URL first.",
          );
  }
}

$("shareRun").addEventListener("change", updateShare);
$("shareReserve").addEventListener("change", updateShare);
for (const id of ["shareCall", "shareReserveSize"]) $(id).addEventListener("input", updateShare);
$("shareView").addEventListener("change", updateShare);

onClick("shareCopy", async () => {
  try {
    await navigator.clipboard.writeText(shared.url);
    $("shareMsg").textContent = tr("コピーしました。", "Copied.");
  } catch {
    $("shareUrl").select();
    $("shareMsg").textContent = tr(
      "コピーできませんでした。上の URL を選んでコピーしてください。",
      "Could not copy. Select the URL above and copy it.",
    );
  }
});

onClick("shareShort", async () => {
  $("shareMsg").textContent = tr("is.gd で短くしています…", "Shortening with is.gd…");
  const long = shared.url;
  try {
    const s = await shorten(long);
    if (shared.url !== long) return; // 待っている間に、共有するものが変わった
    showShare(s, true);
    $("shareMsg").textContent = tr("短縮 URL を作りました。", "The short URL is ready.");
  } catch (err) {
    $("shareMsg").textContent = err.message;
  }
});

/**
 * 画像を共有メニュー（スマホ）に渡せるか。PC では、共有メニューに X が出ないことが多いので使わない。
 * @returns {boolean} 渡せるなら true。
 */
export function sharesFiles() {
  const sample = new File([""], "qr.png", { type: "image/png" });
  return matchMedia("(pointer: coarse)").matches && !!navigator.canShare?.({ files: [sample] });
}

onClick("shareSend", async () => {
  try {
    await navigator.share({
      title: tr("PC-E500 Web エミュレータ PokeComE500Web", "PC-E500 Web Emulator PokeComE500Web"),
      url: shared.url,
    });
  } catch {}
});

onClick("shareClose", () => $("dlgShare").close());
