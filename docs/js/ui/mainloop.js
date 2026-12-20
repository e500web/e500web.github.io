// SPDX-License-Identifier: GPL-2.0-or-later
// メインループ：毎フレーム、本体を進めて画面に描く。
import { CpuHz } from "../core.js";
import { pollPads } from "./controls.js";
import { updateKeySettings } from "./keysettings.js";
import { afterimage, app, input, runner, screen, sound } from "./machine.js";
import { notify } from "./message.js";
import { recordFrame } from "./recordwindow.js";
import { updateTouchPad } from "./touchpad.js";
import { drawnRatio, layout } from "./view.js";

/** 前のフレームの時刻（ミリ秒）。まだ描いていなければ 0。 */
let lastFrame = 0;

/**
 * メインループ（requestAnimationFrame から毎フレーム呼ぶ）。読み込みの手順と本体を進め、液晶を描く。
 * 一時停止中や CPU のエラーで止まっているときは本体を進めず、描くだけ。本体の例外は知らせる。
 * @param {number} now いまの時刻（ミリ秒、requestAnimationFrame が渡す）。フレームの間は 100 ミリ秒までとして数える。
 */
function frame(now) {
  requestAnimationFrame(frame);
  const dt = lastFrame ? Math.min(now - lastFrame, 100) / 1000 : 1 / 60;
  lastFrame = now;
  if (devicePixelRatio !== drawnRatio) layout(); // 倍率の違う画面へウィンドウを移した
  pollPads();
  updateKeySettings();
  updateTouchPad();
  if (app.booted && !app.paused && !app.core.faulted) {
    try {
      runner.tick();
      if (runner.turbo) runTurbo();
      else runRealTime(dt);
    } catch (e) {
      notify(e.message, true);
    }
  }
  if (app.core) {
    const shade = afterimage.step(app.core, dt),
      symbols = [0, 1, 2, 3, 4, 5, 6, 7].map(i => app.core.symbols(i));
    screen.update(shade, symbols);
    recordFrame(shade, symbols, dt);
  }
  screen.draw();
}

/**
 * 読み込み中は、画面の更新の合間にできるだけ速く進める（音は捨てる）。
 * 14 ミリ秒のあいだ、または手順が turbo でなくなるまで、20000 サイクルずつ進める。
 */
function runTurbo() {
  const end = performance.now() + 14;
  while (performance.now() < end && runner.turbo) {
    input.run(20000);
    runner.tick();
  }
  app.core.audio();
  sound.flush();
}

/**
 * 前のフレームから経った時間（dt 秒）の分だけ進め、作られた音を鳴らす。
 * @param {number} dt 前のフレームからの時間（秒）。
 */
function runRealTime(dt) {
  input.run(Math.round(CpuHz * dt * sound.pace));
  runner.tick();
  const samples = app.core.audio();
  if (sound.running) sound.push(samples);
}

/** メインループを始める（1 回だけ呼ぶ）。 */
export const startLoop = () => requestAnimationFrame(frame);
