// SPDX-License-Identifier: GPL-2.0-or-later
// 画面の録画。録画専用の画面を 1280×720 で描き、音と一緒に MediaRecorder で動画にする。
// ウィンドウの大きさや向きが変わっても、動画の大きさは変わらない。
import { Screen } from "./screen.js";

const VideoWidth = 1280,
  VideoHeight = 720,
  FrameRate = 60,
  VideoBitRate = 4_000_000;
/** 本体のまわりの色（ページの背景と同じ）。 */
const Background = "#1e2024";
/** 止めるときに、最初のデータを待つ時間の上限（ミリ秒）。 */
const FirstDataWait = 5000;
/** 録画の長さの上限（秒）。超えたら止める。 */
export const MaxSeconds = 600;
/** 使う形式の候補。X などへそのまま出せる MP4 を先にする。 */
const Formats = [
  'video/mp4;codecs="avc1.640028,mp4a.40.2"',
  'video/mp4;codecs="avc1.4d0028,mp4a.40.2"',
  "video/mp4",
  'video/webm;codecs="vp9,opus"',
  "video/webm",
];

/** 画面の録画。start() で始め、毎フレーム frame() を呼び、stop() で動画を受け取る。 */
export class Recorder {
  /**
   * @param {() => void} interrupted ブラウザが録画を止めたときに呼ぶ関数（そこまでの動画は stop() で受け取れる）。
   */
  constructor(interrupted) {
    this.interrupted = interrupted;
    this.media = null;
    this.stopping = false;
  }
  /**
   * このブラウザで録画できるか。
   * @returns {boolean}
   */
  static get supported() {
    return typeof MediaRecorder !== "undefined" && "captureStream" in HTMLCanvasElement.prototype;
  }
  /**
   * 録画しているか。
   * @returns {boolean}
   */
  get recording() {
    return this.media !== null;
  }
  /**
   * 録画を始める。
   * @param {Screen} screen 見えている画面（キーの印字と押しているキーを写す）。
   * @param {import("./audio.js").Sound} sound 本体の音（出せる状態でなければ、音のない動画になる）。
   * @throws {DOMException} ブラウザが録画を始められないとき。
   */
  start(screen, sound) {
    const canvas = document.createElement("canvas");
    this.source = screen;
    this.screen = new Screen(canvas, screen.keys);
    this.screen.background = Background;
    this.fit();
    this.screen.draw();
    const stream = canvas.captureStream(FrameRate);
    this.audio = sound.tap();
    if (this.audio) stream.addTrack(this.audio.track);
    const mimeType = Formats.find(type => MediaRecorder.isTypeSupported(type));
    const media = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: VideoBitRate });
    this.chunks = [];
    this.seconds = 0;
    this.stopped = new Promise(done => (media.onstop = done));
    this.started = new Promise(
      done =>
        (media.ondataavailable = e => {
          if (!e.data.size) return;
          this.chunks.push(e.data);
          done();
        }),
    );
    media.onerror = () => this.interrupted();
    media.start(1000);
    this.media = media;
  }
  /** 録画専用の画面を、見えている画面の形（画面だけか、ケース全体か）とキーの印字に合わせる。 */
  fit() {
    const { source, screen } = this;
    const mode = source.screenOnly ? "screen" : "whole";
    if (screen.keys !== source.keys) screen.setKeys(source.keys);
    if (screen.mode !== mode) screen.resize(VideoWidth, VideoHeight, mode, 1);
  }
  /**
   * 1 フレーム描く。録画していなければ何もしない。
   * @param {Float32Array} shade ドットごとの濃さ（Screen.update() と同じ）。
   * @param {number[]} symbols 表示シンボルの 8 バイト。
   * @param {number} dt 前のフレームからの時間（秒）。
   */
  frame(shade, symbols, dt) {
    if (!this.media || this.media.state !== "recording") return;
    this.seconds += dt;
    this.fit();
    this.screen.pressed = this.source.pressed;
    this.screen.update(shade, symbols);
    this.screen.dirty = true; // 絵が変わらなくても描く（描かないと、その間の時間が動画に入らない）
    this.screen.draw();
  }
  /**
   * ページが隠れている間は録画を休む（画面も本体も止まるため）。
   * @param {boolean} hidden 隠れているか。
   */
  hold(hidden) {
    if (this.stopping) return; // 最初のデータを待っている間に休むと、届かない
    if (hidden && this.media?.state === "recording") this.media.pause();
    if (!hidden && this.media?.state === "paused") this.media.resume();
  }
  /**
   * 録画を終える。終わるまで recording は true のままなので、呼ぶのは 1 回だけにする。
   * 端末が忙しいと、動画への変換が動き出すまで数秒かかり、その前に止めると空になる。最初のデータが届くのを待って止める。
   * @returns {Promise<{blob: Blob, extension: string, seconds: number}>} 動画、ファイルの拡張子、長さ（秒）。
   */
  async stop() {
    const media = this.media;
    this.stopping = true;
    if (media.state === "paused") media.resume();
    if (media.state === "recording")
      await Promise.race([this.started, new Promise(done => setTimeout(done, FirstDataWait))]);
    this.media = null;
    this.stopping = false;
    if (media.state !== "inactive") media.stop();
    await this.stopped;
    this.audio?.close();
    for (const track of media.stream.getTracks()) track.stop();
    const type = (media.mimeType || "video/mp4").split(";")[0];
    const blob = new Blob(this.chunks, { type });
    this.chunks = [];
    return { blob, extension: type.endsWith("webm") ? "webm" : "mp4", seconds: this.seconds };
  }
}
