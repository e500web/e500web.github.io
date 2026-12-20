// SPDX-License-Identifier: GPL-2.0-or-later
// プログラムの読み込みと、もう一度の実行を始める（手順は ../loader.js）。
import { CpuHz, hex5 } from "../core.js";
import { tr } from "../lang.js";
import { plan, planRerun, planReserve } from "../loader.js";
import { MaxProgramBytes, TooLarge } from "../share.js";
import { app, runner } from "./machine.js";
import { notify } from "./message.js";
import { resume } from "./toolbar.js";

/**
 * 読み込みの手順の先頭に置く、本体が起動し終わるのを待つ手順。
 * @returns {object} 実行したサイクル数が 1.5 秒分を超えたら終わる手順（turbo）。
 */
function waitForBoot() {
  return { label: "起動を待つ", turbo: true, step: c => c.core.cycles > CpuHz * 1.5 };
}

/**
 * プログラムを読み込む手順を作る。
 * @param {string} name ファイルの名前。
 * @param {Uint8Array} bytes ファイルの中身。
 * @param {object} options loader.js の plan() の options。
 * @returns {object[]} 手順の並び。
 * @throws {Error} 1MB を超えるとき、読み込めないファイルのとき。
 */
export function planProgram(name, bytes, options) {
  if (bytes.length > MaxProgramBytes) throw new TooLarge();
  return [waitForBoot(), ...plan(name, bytes, options)];
}

/**
 * プログラムを読み込む手順を始める（本体が起動し終わるのを待ってから）。一時停止していたら再開する。
 * 起動や前の読み込みが終わっていない、手順を作れないときは、エラーを知らせて何もしない（例外は出さない）。
 * @param {string} name ファイルの名前。
 * @param {Uint8Array} bytes ファイルの中身。
 * @param {{run?: boolean, call?: number | null, reserve?: number | null}} options loader.js の plan() の options。
 * @param {string | null} [url=null] ファイルを読んだ URL（共有に使う。なければ null）。
 */
export function startProgram(name, bytes, options, url = null) {
  if (!app.booted || runner.busy) {
    notify(tr("前の読み込みが終わってから読み込んでください。", "Wait until the program being loaded is done."), true);
    return;
  }
  try {
    runner.start(planProgram(name, bytes, options));
    resume();
    app.lastProgram = { name, bytes, url, options };
    notify(tr(`${name} を読み込んでいます…`, `Loading ${name}…`), false, true);
  } catch (e) {
    notify(e.message, true);
  }
}

/**
 * RAM にあるプログラムを、もう一度実行する。一時停止していたら再開する。
 * 起動や前の読み込みが終わっていなければ、知らせて何もしない。
 * @param {number | null} call 機械語なら CALL する番地、BASIC なら null（RUN）。
 */
export function rerun(call) {
  if (!app.booted || runner.busy) {
    notify(tr("前の読み込みが終わってから押してください。", "Wait until the program being loaded is done."), true);
    return;
  }
  const { entry } = runner.ctx; // 最後に読み込んだファイルの番地（共有と SAVE に使う）は、そのまま残す
  runner.start([waitForBoot(), ...planRerun(call)]);
  runner.ctx.entry = entry;
  if (call !== null) runner.ctx.lastCall = call;
  resume();
  const command = call === null ? "RUN" : `CALL &H${hex5(call)}`;
  notify(tr(`${command} で、もう一度実行します。`, `Running it again with ${command}.`));
}

/**
 * プログラムなしで、機械語エリアだけを確保する（?reserve= だけの URL）。
 * @param {number} size 大きさ（バイト。0 で返す）。
 */
export const startReserve = size => runner.start([waitForBoot(), ...planReserve(size)]);
