// SPDX-License-Identifier: GPL-2.0-or-later
// ポケットディスク（X:）の中身の画面（dlgDisk）と、本体の SAVE で書いたファイルのダウンロード。
import { tr } from "../lang.js";
import { $, download, onClick } from "./dom.js";
import { app } from "./machine.js";
import { notify } from "./message.js";

/** URL のプログラムが保存しても、すぐにダウンロードしてよいファイルの拡張子（名前に . がなければよい）。 */
const PlainFile = /^[^.]*$|\.(BAS|BIN|TXT|DAT|ASC|CSV)$/;

/**
 * 本体の SAVE・SAVE M で X: に書かれたファイルを、すぐにダウンロードする。URL のプログラムで開いているときは、
 * 開いただけで PC で動くファイルを渡すことのないように、プログラムとデータのファイルだけにする。
 * @param {string[]} names ファイルの名前。
 */
export function downloadSaved(names) {
  if (app.programSession && !names.every(name => PlainFile.test(name))) {
    notify(
      tr(
        `${names.join("、")} を X: に保存しました。ダウンロードは「ディスクの中身」からできます。`,
        `${names.join(", ")} saved on X:. Download it from "Disk contents".`,
      ),
    );
    return;
  }
  for (const name of names) {
    const file = app.disk.read(name);
    if (file) download(name, file.bytes);
  }
  const all = names.join(tr("、", ", "));
  notify(tr(`${all} を X: に保存し、ダウンロードしました。`, `${all} saved on X: and downloaded.`));
}

/** ディスクの画面の一覧を、いまの中身に合わせる。 */
export function showDisk() {
  const files = app.disk.list();
  const button = (text, label, action) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", action);
    return b;
  };
  $("diskFiles").replaceChildren(
    ...files.map(({ name, size, protect }) => {
      const row = document.createElement("tr"),
        cells = [0, 1, 2].map(() => row.insertCell());
      cells[0].textContent = name + (protect ? tr("（保護）", " (protected)") : "");
      cells[1].textContent = tr(`${size} バイト`, `${size} bytes`);
      cells[2].append(
        button(tr("ダウンロード", "Download"), tr(`${name} をダウンロード`, `Download ${name}`), () =>
          download(name, app.disk.read(name).bytes),
        ),
        button(tr("消す", "Delete"), tr(`${name} を消す`, `Delete ${name}`), () => {
          if (confirm(tr(`${name} をディスクから消します。よろしいですか？`, `Delete ${name} from the disk?`)))
            app.disk.remove(name);
        }),
      );
      return row;
    }),
  );
  $("diskEmpty").hidden = files.length > 0;
  $("diskTemporary").hidden = !app.programSession;
}

for (const id of ["progDisk", "saveDisk"])
  onClick(id, () => {
    if (!app.disk) return;
    $(id).closest("dialog").close();
    showDisk();
    $("dlgDisk").showModal();
  });

onClick("diskClose", () => $("dlgDisk").close());
