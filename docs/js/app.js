// SPDX-License-Identifier: GPL-2.0-or-later
// PC-E500 Web エミュレータ PokeComE500Web の始まり。ボタンやウィンドウは ui/ の各ファイルが受け持ち、ここは起動だけをする。
import createE500 from "../e500core.js";
import "./ui/controls.js";
import "./ui/loadwindow.js";
import "./ui/savewindow.js";
import "./ui/xwindow.js";
import "./ui/homescreen.js";
import "./ui/helpwindow.js";
import { downloadSaved } from "./ui/diskwindow.js";
import { loadBindings } from "./ui/keysettings.js";
import { app, input, newCore, runner, screen, sound } from "./ui/machine.js";
import { startLoop } from "./ui/mainloop.js";
import { hideMessage, notify } from "./ui/message.js";
import { startOffline } from "./ui/offline.js";
import { planProgram, startProgram, startReserve } from "./ui/programs.js";
import { updateRecordButton } from "./ui/recordwindow.js";
import { loadRom } from "./ui/romwindow.js";
import { keepDisk, openSaved, startSaving } from "./ui/saving.js";
import { openAfterimage } from "./ui/toolbar.js";
import { programFromUrl } from "./ui/urlprogram.js";
import { layout, openView } from "./ui/view.js";
import { openSound } from "./ui/volume.js";
import { hex5 } from "./core.js";
import { Disk } from "./disk.js";
import { tr } from "./lang.js";

/**
 * 起動する：コア（wasm）と ROM を読んで本体を作り、URL にプログラムがあればその読み込みを始め、なければ保存した
 * 状態から続ける。URL のプログラムが読めないときは知らせるだけで、起動は続ける。
 * @returns {Promise<void>}
 * @throws {Error} コアや ROM を読み込めない、本体を作れないとき（呼ぶ側が知らせる）。
 */
async function boot() {
  notify(tr("準備しています…", "Getting ready…"), false, true);
  app.mod = await createE500({ locateFile: f => new URL("../" + f, import.meta.url).href });
  app.rom = await loadRom();
  app.disk = new Disk(app.mod, { changed: keepDisk, saved: downloadSaved });
  newCore();
  hideMessage(); // 「準備しています…」を消す
  layout();
  startLoop(); // URL のファイルを待つ間も、本体の絵は出しておく

  let program = null,
    problem = false; // エラーを知らせているか（続きから始めることより大事なので、上書きしない）
  try {
    const asked = await programFromUrl();
    if (asked && !asked.reserveOnly) planProgram(asked.name, asked.bytes, asked.options); // 読み込めないものは、ここで断る
    program = asked;
  } catch (e) {
    notify(e.message, true);
    problem = true;
  }
  app.programSession = !!program && !program.reserveOnly;
  await openSaved(problem);
  app.booted = true;
  await startSaving();

  if (program?.reserveOnly) startReserve(program.options.reserve);
  else if (program) {
    // iPhone の「ホーム画面に追加」で、アイコンの名前の初めの値になる。
    document.querySelector("meta[name=apple-mobile-web-app-title]").content = program.name.replace(/\.\w+$/, "");
    startProgram(program.name, program.bytes, program.options, program.url);
    app.urlProgram = app.lastProgram;
  }
}

(async () => {
  await openView();
  await openAfterimage();
  await loadBindings();
  updateRecordButton();
  await openSound();
  try {
    await boot();
  } catch (e) {
    notify(e.message, true);
    console.error(e);
  }
  startOffline(); // 起動できなかったときも、直した版を受け取れるようにする
})();

// 試験と調べもの用（ブラウザのコンソールから使う）。
window.e500 = {
  get core() {
    return app.core;
  },
  get disk() {
    return app.disk;
  },
  input,
  runner,
  screen,
  sound,
  startProgram,
  hex5,
};
