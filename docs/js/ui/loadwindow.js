// SPDX-License-Identifier: GPL-2.0-or-later
// 「プログラムを読み込む」の画面（dlgProgram）と、ページに落としたファイルの読み込み。
import { callAddresses, machineCodeArea, savedBasic } from "../basicram.js";
import { hex5 } from "../core.js";
import { tr } from "../lang.js";
import { MaxProgramBytes, TooLarge } from "../share.js";
import { $, onClick } from "./dom.js";
import { parseHex } from "./fields.js";
import { app, runner } from "./machine.js";
import { notify } from "./message.js";
import { rerun, startProgram } from "./programs.js";
import { openShare } from "./sharewindow.js";
import { fetchProgram } from "./urlprogram.js";

onClick("btnProgram", () => {
  $("progFile").value = $("progUrl").value = "";
  $("progLinkOut").textContent = "";
  showAgain();
  $("dlgProgram").showModal();
});

// ---- もう一度実行 ------------------------------------------------------------------------------
/**
 * その番地に何か入っているか（使っていない RAM は、同じ値が続く）。
 * @param {number} address 番地。
 * @returns {boolean}
 */
const written = address => new Set(app.core.dump(address, Math.min(16, 0x100000 - address))).size > 1;

/**
 * 「もう一度実行」を、いま RAM にあるものに合わせる（何もなければ出さない）。CALL する番地の初めの値は、最後に
 * 読み込んだ BIN の番地、BASIC のプログラムにある CALL の番地、機械語エリアの先頭の順に決める。
 */
function showAgain() {
  const { core } = app,
    basic = !!core && !!savedBasic(core),
    area = core && machineCodeArea(core),
    call =
      core &&
      (runner.ctx.lastCall ?? callAddresses(core)[0] ?? (area?.size && written(area.start) ? area.start : null));
  $("progAgain").hidden = !basic && call === null;
  $("againBasic").disabled = !basic;
  $("againAddress").value = call === null ? "" : hex5(call);
  $("againMsg").textContent = "";
}

onClick("againBasic", () => {
  $("dlgProgram").close();
  rerun(null);
});

onClick("againCall", () => {
  try {
    const call = parseHex($("againAddress").value, 0xfffff, tr("CALL する番地", "CALL address"));
    if (call === null) throw new Error(tr("CALL する番地を入れてください。", "Enter the CALL address."));
    if (!written(call))
      throw new Error(tr(`${hex5(call)} に機械語のプログラムがありません。`, `There is no program at ${hex5(call)}.`));
    $("dlgProgram").close();
    rerun(call);
  } catch (err) {
    $("againMsg").textContent = err.message;
  }
});

// Enter で「読み込む」が押されないようにする。
$("againAddress").addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  $("againCall").click();
});

// ---- 読み込む ----------------------------------------------------------------------------------

/**
 * 選んだか落としたファイルを読んで、読み込みを始める。大きすぎるか、読めない（フォルダなど）ときは、知らせる。
 * @param {File} file ファイル。
 * @param {boolean} run 読み込んだあとに実行するか。
 * @returns {Promise<void>}
 */
async function startFile(file, run) {
  try {
    if (file.size > MaxProgramBytes) throw new TooLarge();
    startProgram(file.name, new Uint8Array(await file.arrayBuffer()), { run, call: null });
  } catch (err) {
    notify(
      err instanceof TooLarge ? err.message : tr(`${file.name} を読めません。`, `Could not read ${file.name}.`),
      true,
    );
  }
}

onClick("progLoad", async () => {
  const run = $("progRun").checked,
    file = $("progFile").files[0],
    url = $("progUrl").value.trim(),
    source = $("progSource").value;
  $("dlgProgram").close();
  if (file) startFile(file, run);
  else if (url) {
    try {
      const p = await fetchProgram(url);
      startProgram(p.name, p.bytes, { run, call: null }, p.url);
    } catch (err) {
      notify(err.message, true);
    }
  } else if (source.trim()) startProgram("PASTE.BAS", new TextEncoder().encode(source), { run, call: null });
});

// 貼り付けたソースの URL と QR コードは、共有の画面で作る（閉じると、この画面に戻る）。
onClick("progLink", () => {
  const source = $("progSource").value.trim().replace(/\r\n?/g, "\n");
  $("progLinkOut").textContent = source
    ? ""
    : tr("上の欄に BASIC のソースを書いてから押してください。", "Put BASIC source in the box first.");
  if (!source) return;
  const options = { run: $("progRun").checked, call: null };
  openShare({ name: "PASTE.BAS", bytes: new TextEncoder().encode(source), url: null, options });
});

onClick("progCancel", () => $("dlgProgram").close());

// ---- ファイルを落とす --------------------------------------------------------------------------
// ファイルを落としても読み込める。ダイアログのファイルの欄に落としたときは、その欄に入る。

/**
 * ファイルの欄に落とそうとしているか。
 * @param {DragEvent} e
 * @returns {boolean}
 */
const overFileField = e => e.target instanceof Element && !!e.target.closest("input[type=file]:enabled");

document.addEventListener("dragover", e => {
  if (!overFileField(e)) e.preventDefault();
});

document.addEventListener("drop", e => {
  if (overFileField(e)) return;
  e.preventDefault();
  if (document.querySelector("dialog[open]")) return;
  const file = e.dataTransfer?.files?.[0];
  if (file) startFile(file, true);
});
