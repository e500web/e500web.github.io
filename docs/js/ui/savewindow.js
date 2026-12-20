// SPDX-License-Identifier: GPL-2.0-or-later
// 「プログラムを保存する」の画面（dlgSave）。
import { machineCodeArea, savedBasic, unreadableProgram } from "../basicram.js";
import { basicText } from "../basictext.js";
import { readHeader, savedMemory } from "../bin.js";
import { hex5 } from "../core.js";
import { tr } from "../lang.js";
import { $, chosen, download, onClick } from "./dom.js";
import { areaNowText, fileName, parseHex } from "./fields.js";
import { app, runner } from "./machine.js";
import { notify } from "./message.js";

/** SAVE の画面を開いたときに RAM にあった BASIC（本体が保存した形）。なければ null。 */
let saveBasic = null;

onClick("btnSave", () => {
  if (!app.core) return;
  saveBasic = savedBasic(app.core);
  const unreadable = unreadableProgram(app.core);
  $("saveBasicNow").textContent = saveBasic
    ? tr(`（いま ${saveBasic.length} バイト）`, ` (${saveBasic.length} bytes now)`)
    : unreadable
      ? tr(`（${unreadable}）`, ` (${unreadable})`)
      : tr("（いまはプログラムがありません）", " (there is no program now)");
  // 番地の初めの値：最後に読み込んだ BIN の範囲。なければ、いまの機械語エリア。
  const bin = app.lastProgram && readHeader(app.lastProgram.bytes),
    area = machineCodeArea(app.core);
  let range = null;
  if (bin) range = [bin.start, bin.start + bin.length - 1, runner.ctx.entry ?? bin.exec];
  else if (area?.size) range = [area.start, area.start + area.size - 1, null];
  $("saveStart").value = range ? hex5(range[0]) : "";
  $("saveEnd").value = range ? hex5(range[1]) : "";
  $("saveExec").value = range?.[2] != null ? hex5(range[2]) : "";
  $("saveFrom").textContent = bin
    ? tr(`最後に読み込んだ ${app.lastProgram.name} の範囲です。`, `The range of ${app.lastProgram.name}, loaded last.`)
    : areaNowText(area);
  $("saveName").value = fileName(app.lastProgram?.name.replace(/\.[^.]*$/, ""), "PROGRAM").toUpperCase();
  const what = saveBasic && !bin ? "basic" : "bin";
  for (const radio of document.querySelectorAll("input[name=saveWhat]")) {
    radio.disabled = radio.value === "basic" && !saveBasic;
    radio.checked = radio.value === what;
  }
  updateSave();
  $("dlgSave").showModal();
});

/** 選んだもの（BASIC か機械語か）に合わせて、使わない欄を選べなくし、注意の文を消す。 */
function updateSave() {
  const bin = chosen("saveWhat") === "bin";
  for (const input of $("saveBasicFields").querySelectorAll("input")) input.disabled = bin;
  for (const input of $("saveBinFields").querySelectorAll("input")) input.disabled = !bin;
  $("saveExtension").textContent = bin ? ".BIN" : ".BAS";
  $("saveMsg").textContent = "";
}

for (const radio of document.querySelectorAll("input[name=saveWhat]")) radio.addEventListener("change", updateSave);

/**
 * SAVE の画面の選択から、保存するファイルの中身を作る。
 * @returns {{bytes: Uint8Array, lost: number}} lost：テキストにできず「?」にした文字の数。
 * @throws {Error} 番地が読めないとき、範囲が正しくないとき。
 */
function saveContents() {
  if (chosen("saveWhat") === "basic") {
    if (chosen("saveForm") === "tokens") return { bytes: saveBasic, lost: 0 };
    const { text, lost } = basicText(saveBasic);
    return { bytes: new TextEncoder().encode(text), lost };
  }
  const start = parseHex($("saveStart").value, 0xfffff, tr("始まりの番地", "Start address")),
    end = parseHex($("saveEnd").value, 0xfffff, tr("終わりの番地", "End address")),
    exec = parseHex($("saveExec").value, 0xfffff, tr("CALL する番地", "CALL address"));
  if (start === null || end === null)
    throw new Error(tr("始まりと終わりの番地を入れてください。", "Enter the start and end addresses."));
  if (end < start)
    throw new Error(tr("終わりの番地が、始まりの番地より前です。", "The end address is before the start address."));
  return { bytes: savedMemory(app.core, start, end, exec), lost: 0 };
}

onClick("saveFile", () => {
  try {
    const { bytes, lost } = saveContents();
    const name = fileName($("saveName").value, "PROGRAM") + $("saveExtension").textContent;
    download(name, bytes);
    $("dlgSave").close();
    if (lost)
      notify(
        tr(
          `${name} を保存しました。テキストにできない ${lost} 文字を「?」にしました。元のまま残すには「本体の形」で保存してください。`,
          `${name} saved. ${lost} characters that text cannot hold became "?". Save in the machine's form to keep them.`,
        ),
        true,
      );
    else notify(tr(`${name} を保存しました（${bytes.length}バイト）。`, `${name} saved (${bytes.length} bytes).`));
  } catch (err) {
    $("saveMsg").textContent = err.message;
  }
});

onClick("saveCancel", () => $("dlgSave").close());
