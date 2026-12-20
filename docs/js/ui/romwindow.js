// SPDX-License-Identifier: GPL-2.0-or-later
// 使う ROM を選ぶ画面（dlgRom）と、選んだ ROM の読み込み。
import { tr } from "../lang.js";
import * as store from "../store.js";
import { $, onClick } from "./dom.js";
import { app } from "./machine.js";
import { saveState } from "./saving.js";
import { params } from "./urlprogram.js";

/**
 * 使う ROM を用意する。保存した選択（romChoice）が "own" で、保存した ROM があれば、それを使う。そうでないときと、
 * URL に rom=builtin（前の版の rom=compat も）があるときは、ROM を使わない内蔵の本体で動かす。
 * @returns {Promise<{bytes: Uint8Array, name: string} | null>} ROM とファイルの名前。内蔵の本体なら null。
 */
export async function loadRom() {
  if (["builtin", "compat"].includes(params.get("rom")) || (await store.get("romChoice")) !== "own") return null;
  const own = await store.get("ownRom");
  return own?.bytes ? { bytes: new Uint8Array(own.bytes), name: own.name } : null;
}

onClick("btnRom", async () => {
  $("romFile").value = $("romMsg").textContent = "";
  const own = await store.get("ownRom");
  $("romNow").textContent = app.rom
    ? tr(`いまは ${app.rom.name} で動いています。`, `Running on ${app.rom.name} now.`)
    : tr("いまは ROM なしで動いています。", "Running without a ROM now.");
  $("romOwnName").textContent = own
    ? tr(
        `保存してある ROM：${own.name}（${own.bytes.byteLength / 1024}KB）`,
        `Saved ROM: ${own.name} (${own.bytes.byteLength / 1024}KB)`,
      )
    : tr("まだ保存していません。", "No ROM is saved yet.");
  $("romUseOwn").disabled = !own;
  $("romForget").disabled = !own;
  $("dlgRom").showModal();
});

/** 選んだ ROM で開き直す。URL の rom= は取る（残すと内蔵の本体のままになる）。 */
function restartWithRom() {
  const url = new URL(location.href);
  if (!url.searchParams.has("rom")) {
    location.reload();
    return;
  }
  url.searchParams.delete("rom");
  location.replace(url);
}

$("romFile").addEventListener("change", async () => {
  const file = $("romFile").files[0];
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  // 256KB（PC-E500 など）か、384KB（PC-E500S・E650・U6000：拡張 ROM 128KB ＋ 本体 256KB）。
  if (bytes.length !== 256 * 1024 && bytes.length !== 384 * 1024) {
    $("romMsg").textContent = tr(
      "PC-E500 シリーズの ROM ファイル（256KB か 384KB）を選んでください。",
      "Choose a ROM file of the PC-E500 series (256KB or 384KB).",
    );
    return;
  }
  await saveState();
  await store.set("ownRom", { name: file.name, bytes: bytes.buffer });
  if ((await store.get("ownRom"))?.name !== file.name) {
    $("romMsg").textContent = tr(
      "ROM をこの端末に保存できませんでした（空きが足りないか、ブラウザが保存を許していません）。",
      "Could not save the ROM on this device (not enough space, or the browser does not allow saving).",
    );
    return;
  }
  await store.set("romChoice", "own");
  restartWithRom();
});

onClick("romUseOwn", async () => {
  await saveState();
  await store.set("romChoice", "own");
  restartWithRom();
});

onClick("romUseBuiltin", async () => {
  await saveState();
  await store.set("romChoice", "builtin");
  restartWithRom();
});

onClick("romForget", async () => {
  if (
    !confirm(
      tr("この端末に保存した ROM を消します。よろしいですか？", "This deletes the ROM saved on this device. Go ahead?"),
    )
  )
    return;
  await store.remove("ownRom");
  await store.set("romChoice", "builtin");
  location.reload();
});

onClick("romClose", () => $("dlgRom").close());
