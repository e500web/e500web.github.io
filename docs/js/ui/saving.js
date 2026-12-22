// SPDX-License-Identifier: GPL-2.0-or-later
// この端末（ブラウザ）への保存：本体の状態（RAM の中身など）と、ポケットディスクのファイル。
//
// 本体の状態は { bytes, mark, at, call } で保存する（前の版では bytes だけ）。同じ本体をいくつかのタブで開けるので、
// 最後に使ったタブだけが保存する。タブを前に出したときは、次の順に引き継ぐ：
//   1. announce()  「使い始めた」と知らせる
//   2. 使っていたタブが、状態を保存して「保存した」と答え、それからは保存しない（superseded）
//   3. takeOver()  保存してあるものの印（mark）が、このタブの知っているものと違えば、読み直す
// ディスクのファイルも、同じように印（diskMark）を見て読み直す。
import { CpuHz } from "../core.js";
import { tr } from "../lang.js";
import * as store from "../store.js";
import { showDisk } from "./diskwindow.js";
import { $ } from "./dom.js";
import { app, input, runner, sound } from "./machine.js";
import { notify } from "./message.js";

// ---- このタブの状態 ----------------------------------------------------------------------------
/** このタブの印の始まり。 */
const tabId = Math.random().toString(36).slice(2);

/** 保存してよいか。戻し終える前や、読めなかったときに保存すると、残っている状態を消してしまう。 */
let stateReady = false;

/** 最後に保存したか戻したときの、本体のサイクル数と、状態の印。 */
let savedCycles = null,
  stateMark = null;

/** このタブのディスクの中身の印（"diskMark" に保存したもの。ディスクは、どの ROM のタブでも同じ）。 */
let diskMark = null;

/** このタブで保存した回数（印に使う）と、保存できないことをもう知らせたか。 */
let saveCount = 0,
  saveFailed = false;

/** ほかのタブが使い始めたか（このタブに戻るまで保存しない）。戻って確かめている間か。確かめている間に、また使われ始めたか。 */
let superseded = false,
  checking = false,
  taken = false;

// ---- タブの間の知らせ --------------------------------------------------------------------------
// { taking: 本体 } は使い始めたこと、{ saved: 本体 } は、それを受けて状態を保存し終えたこと。
const tabs = globalThis.BroadcastChannel ? new BroadcastChannel("pc-e500-web") : null;
tabs?.addEventListener("message", async e => {
  if (!app.booted || app.programSession || (superseded && !checking) || document.hasFocus()) return;
  if (e.data.taking !== stateKey()) return;
  await saveState(); // ほかのタブが使っていたなら（superseded）保存しない：このタブの状態は、保存したものより古い
  superseded = taken = true; // 確かめている間なら、確かめ終えても保存しないまま
  tabs.postMessage({ saved: stateKey() });
});

/**
 * このタブを使い始めたことを知らせ、使っていたタブが状態を保存し終えるのを待つ（ほかにタブがなければ、答えは来ない）。
 * @returns {Promise<void>} 答えが来たか、0.4 秒たったら終わる。
 */
function announce() {
  if (!tabs) return Promise.resolve();
  return new Promise(done => {
    const answered = e => {
      if (e.data.saved !== stateKey()) return;
      tabs.removeEventListener("message", answered);
      done();
    };
    tabs.addEventListener("message", answered);
    setTimeout(() => {
      tabs.removeEventListener("message", answered);
      done();
    }, 400);
    tabs.postMessage({ taking: stateKey() });
  });
}

// ---- 本体の状態 --------------------------------------------------------------------------------
/**
 * 状態を保存する名前（ROM の名札と内蔵 RAM の容量で分ける）。app.rom と app.core ができてから呼ぶ。
 * @returns {string} "state:<romTag>:<容量 KB>"。内蔵の本体なら "state:builtin:<容量 KB>"。
 */
function stateKey() {
  return `state:${app.rom ? store.romTag(app.rom.bytes) : "builtin"}:${app.core.internalKB}`;
}

/**
 * いまの状態をこの端末に保存する。起動が終わっていない、URL のプログラムを実行中、ほかのタブが使っている、
 * 前に保存してから本体が動いていない、状態を保存できないときは何もしない。
 * 10 秒ごと、ページから離れたとき・閉じるとき、ROM を切り替える前に呼ぶ。
 * @param {boolean} [leaving=true] ディスクと通信中などで保存できないとき、できるところまで本体を進めるか
 *   （本体の時間で 10 秒まで。実際には一瞬）。false なら、次の機会に任せる。
 * @returns {Promise<void>}
 */
export async function saveState(leaving = true) {
  if (!stateReady || superseded || app.programSession || app.core.cycles === savedCycles) return;
  let bytes = app.core.snapshot();
  for (let i = 0; !bytes && leaving && i < 1000; i++) {
    input.run(CpuHz / 100);
    bytes = app.core.snapshot();
  }
  if (!bytes) return;
  const before = stateMark,
    beforeDisk = diskMark,
    mark = `${tabId}:${++saveCount}`,
    files = app.disk.takeChanged(); // 書きかけのファイルは、状態と一緒に書き出される
  stateMark = mark;
  savedCycles = app.core.cycles;
  const state = { bytes, mark, at: Date.now(), call: runner.ctx.lastCall };
  if (await store.setAll([[stateKey(), state], ...diskValues(files)])) return;
  if (stateMark === mark) stateMark = before;
  savedCycles = null;
  if (files.length) {
    diskMark = beforeDisk;
    keepDisk(files); // 状態が大きくて入らないだけなら、ファイルは残せる
  }
  if (!saveFailed)
    notify(
      tr(
        "RAM の中身をこの端末に保存できません（空きが足りないか、ブラウザが保存を許していません）。必要なプログラムは SAVE でファイルにしてください。",
        "Could not keep the RAM on this device (not enough space, or the browser does not allow saving). Use SAVE to keep your programs as files.",
      ),
      true,
    );
  saveFailed = true;
}

/**
 * 保存してあった状態に戻す（起動のとき）。前の版の内蔵の本体が保存したものは、RAM だけを引き継ぐ。
 * @returns {Promise<string>} 知らせる文（何も戻さなければ ""）。
 * @throws {Error} 保存したものを読めないとき。
 */
async function restoreState() {
  const saved = await store.read(stateKey());
  if (!saved) return "";
  const bytes = new Uint8Array(saved.bytes ?? saved);
  if (!app.core.restore(bytes)) {
    if (!app.rom && app.core.adopt(bytes)) {
      runner.ctx.lastCall = saved.call ?? null;
      return tr(
        "エミュレータが新しくなったので、RAM の中身を引き継いでリセットしました。",
        "The emulator was updated, so the machine was reset. The RAM was carried over.",
      );
    }
    return tr(
      "保存してあった RAM の中身を戻せなかったので、初めから始めます。",
      "Could not bring back the RAM kept on this device, so the machine starts afresh.",
    );
  }
  savedCycles = app.core.cycles;
  stateMark = saved.mark ?? null;
  runner.ctx.lastCall = saved.call ?? null;
  return tr("前回の続きから始めます。", "Continuing from where you left off.");
}

/**
 * 動かしている本体を、ほかのタブが保存した状態に切り替える。読み込んでいる途中のプログラムがあれば、やめる。
 * @param {object} saved 保存してあった状態。
 * @returns {boolean} 切り替えたら true。読めない状態なら、上書きしないようにこのタブの保存をやめて false。
 */
function switchTo(saved) {
  runner.cancel();
  input.clear();
  app.disk.mount(app.core); // 開いているファイルを閉じる（開いたままでは戻せない）
  if (!app.core.restore(new Uint8Array(saved.bytes ?? saved))) {
    stateReady = false; // 新しい版のページが保存したものなど
    notify(
      tr(
        "ほかのタブで保存した続きを読めません。このページを再読み込みしてください。",
        "Cannot read what another tab saved. Reload this page.",
      ),
      true,
    );
    return false;
  }
  savedCycles = app.core.cycles;
  stateMark = saved.mark ?? null;
  runner.ctx.lastCall = saved.call ?? null;
  sound.flush();
  notify(
    tr("ほかのタブで使っていた本体の続きに切り替えました。", "Switched to the machine as you left it in another tab."),
  );
  return true;
}

/**
 * このタブを使い始めたとき（前に出したとき）：ほかのタブで進めた続きがあれば、それに切り替える。
 * 読み込んでいる途中のプログラムがあれば、やめる。ディスクの中身も、ほかのタブで変わっていれば読み直す。
 * @returns {Promise<void>}
 */
async function takeOver() {
  if (!stateReady || checking || app.programSession) return;
  checking = true; // 古い状態で上書きしないのは superseded に任せる（このタブが最後に使っていたなら、保存してよい）
  taken = false;
  try {
    await announce();
    const mine = stateMark, // 読んでいる間に、このタブが保存することがある（そのときは、このタブのほうが新しい）
      saved = await store.read(stateKey()),
      newDiskMark = (await store.read("diskMark")) ?? null,
      files = newDiskMark === diskMark ? null : await store.entries("disk:");
    if (saved && stateMark === mine && (saved.mark ?? null) !== mine && !switchTo(saved)) return;
    if (files) {
      app.disk.fill(files);
      diskMark = newDiskMark;
      if ($("dlgDisk").open) showDisk();
    }
    superseded = taken; // 確かめている間に、ほかのタブがまた使い始めたら、保存しないまま
  } catch (e) {
    console.warn(e);
  } finally {
    checking = false;
  }
  if (taken && document.hasFocus()) takeOver(); // 確かめている間に、ほかのタブが使い始め、またこのタブを前に出した
}

/**
 * 保存してある本体の状態を消す（本体を初期化したとき）。URL のプログラムで開いているなら、保存してあるのは
 * 別の本体の状態なので、何もしない。
 * @returns {Promise<void>}
 */
export async function forgetState() {
  if (app.programSession) return;
  await store.setAll([[stateKey(), undefined]]);
  savedCycles = stateMark = null;
  stateReady = true;
}

// ---- ポケットディスク --------------------------------------------------------------------------
/**
 * 変わったファイルを保存するための、名前と値の組（NAME は 2 つのファイルを変えるので、まとめて保存する）。
 * @param {string[]} names 変わったファイルの名前。
 * @returns {[string, any][]} store.setAll() に渡すもの。names が空なら空。
 */
function diskValues(names) {
  if (!names.length) return [];
  diskMark = `${tabId}:${++saveCount}`;
  return [["diskMark", diskMark], ...names.map(name => ["disk:" + name, app.disk.read(name) ?? undefined])];
}

/**
 * 変わったファイルを、この端末に保存する（ファイルごとに "disk:名前"）。消えたファイルは消す。保存できなければ知らせる。
 * URL のプログラムを実行中は、RAM と同じく保存しない（リンク先のプログラムに、手元のディスクを消させない）。
 * @param {string[]} names 変わったファイルの名前。
 * @returns {Promise<void>}
 */
export async function keepDisk(names) {
  if ($("dlgDisk").open) showDisk();
  if (app.programSession) return;
  const before = diskMark;
  if (await store.setAll(diskValues(names))) return;
  diskMark = before; // 新しい印のままだと、次に前に出したとき、保存してある古い中身に戻してしまう
  notify(
    tr(
      "ポケットディスクの変更をこの端末に保存できませんでした（空きが足りないか、ブラウザが保存を許していません）。必要なファイルはダウンロードしてください。",
      "Could not keep the change to the pocket disk on this device (not enough space, or the browser does not allow saving). Download the files you need.",
    ),
    true,
  );
}

// ---- 始まりと終わり ----------------------------------------------------------------------------
/**
 * この端末に残してあるディスクの中身と本体の状態を読み、前回の続きにする（起動のとき）。URL のプログラムで開いたときは、
 * ディスクの中身だけを読む。状態を読めなければ知らせ、残っているものを消さないように、この画面では保存しない。
 * @param {boolean} quiet 続きから始めることを知らせないか（もっと大事なことを知らせているとき）。
 * @returns {Promise<void>}
 */
export async function openSaved(quiet) {
  // 使い始めるなら、ほかのタブが保存し終えてから読む。後ろで開いたのなら、前に出すまで保存しない
  superseded = !document.hasFocus();
  if (!app.programSession && !superseded) await announce();
  diskMark = (await store.get("diskMark")) ?? null;
  app.disk.fill(await store.entries("disk:").catch(() => []));
  if (app.programSession) return;
  try {
    const message = await restoreState();
    if (message && !quiet) notify(message);
    stateReady = true;
  } catch (e) {
    console.warn(e);
    notify(
      tr(
        "この端末に保存した RAM の中身を読めませんでした。残っているものを消さないように、この画面での変更は保存しません。",
        "Could not read the RAM kept on this device. To leave it untouched, changes on this page will not be saved.",
      ),
      true,
    );
  }
}

/**
 * 本体を動かし始めたら呼ぶ：10 秒ごとに状態を保存する。
 * @returns {Promise<void>}
 */
export async function startSaving() {
  setInterval(() => saveState(false), 10000);
  if (superseded && document.hasFocus()) await takeOver(); // 起動している間に、前に出した
}

// 使うのをやめたかもしれないときに保存し、また使い始めたときに読み直す。
window.addEventListener("blur", () => saveState()); // ほかのウィンドウで続きを使うかもしれない
document.addEventListener("visibilitychange", () => {
  if (document.hidden) saveState();
  else takeOver();
});
window.addEventListener("focus", takeOver);

// focus が来ないまま使い始めたとき
for (const touched of ["pointerdown", "keydown"])
  window.addEventListener(touched, () => superseded && takeOver(), true);

window.addEventListener("pageshow", e => {
  if (e.persisted) takeOver(); // 「戻る」で、閉じたときのまま出てきた
});

// 再読み込みや移動では、pagehide で始めた保存は終わらないことがある。移る前に来る beforeunload でも保存する。
for (const leaving of ["beforeunload", "pagehide"]) window.addEventListener(leaving, () => saveState());
