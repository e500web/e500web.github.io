// SPDX-License-Identifier: GPL-2.0-or-later
// 録画のボタンと、録画を確かめて保存する画面（dlgRecord）。録画そのものは ../recorder.js がする。
import { tr } from "../lang.js";
import { MaxSeconds, Recorder } from "../recorder.js";
import { $, onClick } from "./dom.js";
import { app, screen, sound } from "./machine.js";
import { notify } from "./message.js";
import { unlockSound } from "./volume.js";

const recorder = new Recorder(() => stopRecording());
/** 見せている録画（dlgRecord を開いている間だけ）。 */
let recording = null;

/**
 * 秒を「分:秒」にする。
 * @param {number} seconds 秒。
 * @returns {string}
 */
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** 録画のボタンの絵と説明を、録画しているかに合わせる。 */
export function updateRecordButton() {
  $("btnRecord").classList.toggle("recording", recorder.recording);
  $("recordTime").textContent = recorder.recording ? clock(recorder.seconds) : "";
  $("btnRecord").title = recorder.recording
    ? tr("録画を止める", "Stop recording")
    : tr("画面を録画する", "Record the screen");
}

/**
 * 録画している間、1 フレームを送って時間を出す。上限の長さになったら止める。
 * @param {Float32Array} shade 液晶のドットの濃さ（Afterimage.step() の戻り値）。
 * @param {number[]} symbols 表示シンボルの 8 バイト。
 * @param {number} dt 前のフレームからの時間（秒）。
 */
export function recordFrame(shade, symbols, dt) {
  if (!recorder.recording) return;
  recorder.frame(shade, symbols, dt);
  const time = clock(recorder.seconds);
  if ($("recordTime").textContent !== time) $("recordTime").textContent = time;
  if (recorder.seconds >= MaxSeconds) stopRecording();
}

/** 録画を止め、再生して保存できるダイアログを出す。録画していなければ何もしない。 */
async function stopRecording() {
  if (!recorder.recording || $("btnRecord").disabled) return;
  $("btnRecord").disabled = true; // 止め終わるまで、もう一度押せないようにする
  const { blob, extension, seconds } = await recorder.stop();
  $("btnRecord").disabled = false;
  updateRecordButton();
  if (!blob.size) {
    notify(tr("録画できませんでした。", "Nothing was recorded."), true);
    return;
  }
  const now = new Date(),
    stamp = new Date(now - now.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 19)
      .replace(/[-:]/g, "")
      .replace("T", "_");
  recording = new File([blob], `PC-E500_${stamp}.${extension}`, { type: blob.type });
  const url = URL.createObjectURL(recording);
  $("recordVideo").src = url;
  $("recordSave").href = url;
  $("recordSave").download = recording.name;
  $("recordShare").hidden = !navigator.canShare?.({ files: [recording] });
  const size = (blob.size / 1048576).toFixed(1);
  $("recordInfo").textContent = tr(
    `${recording.name}（1280×720、${clock(seconds)}、${size}MB）`,
    `${recording.name} (1280×720, ${clock(seconds)}, ${size} MB)`,
  );
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  $("dlgRecord").showModal();
}

$("btnRecord").hidden = !Recorder.supported;

onClick("btnRecord", async () => {
  $("btnRecord").blur();
  if (recorder.recording) {
    await stopRecording();
    return;
  }
  if (!app.core) return;
  // 音も録るため、先に出せるようにする（出せない端末では、少し待って音なしで始める）
  await Promise.race([unlockSound(), new Promise(done => setTimeout(done, 1500))]);
  if (recorder.recording) return; // 待っている間に、もう一度押された
  try {
    recorder.start(screen, sound);
  } catch (e) {
    notify(tr(`録画を始められません（${e.message}）。`, `Could not start recording (${e.message}).`), true);
  }
  updateRecordButton();
});

onClick("recordShare", async () => {
  try {
    await navigator.share({ files: [recording] });
  } catch {} // やめたとき
});

onClick("recordClose", () => $("dlgRecord").close());

$("dlgRecord").addEventListener("close", () => {
  $("recordVideo").pause();
  URL.revokeObjectURL($("recordVideo").src);
  $("recordVideo").removeAttribute("src");
  recording = null;
});

// ページが隠れている間は描かないので、録画も休む。
document.addEventListener("visibilitychange", () => recorder.hold(document.hidden));
