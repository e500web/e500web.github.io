// SPDX-License-Identifier: GPL-2.0-or-later
// 音の出口。ブラウザは利用者の操作（タップ・クリック・キー）があるまで音を出させないので、最初の操作で start() する。
/** 溜めておくサンプルの数（0.06 秒分）。多ければ本体を少し遅く、少なければ速く進めて、この量に保つ。 */
const Target = 2880;

/**
 * 本体の音を鳴らす係。AudioContext と AudioWorklet（audio-worklet.js の "e500-sound"）を持つ。
 *
 * 作ってすぐは鳴らない。利用者の操作の中で {@link Sound#start} を呼んでから、
 * {@link Sound#push} で波形を送る。
 */
export class Sound {
  /** まだ AudioContext を作らない（start() で作る）。 */
  constructor() {
    this.ctx = null;
    this.node = null;
    this.volume = 0.5; // 音量（0〜1。初めの値は Windows 版と同じ）
    this.muted = false;
    this.ready = false;
    this.failed = false;
    this.level = Target; // 溜まっている量を、ならした値
  }
  /**
   * 利用者の操作の中で呼ぶ。
   * 音を出せるようにする。初めてのときは AudioContext（48kHz）と AudioWorklet を作ってつなぐ。
   * 止まっている AudioContext は再開する。対応していないブラウザでは、それからはいつも false を返す。
   * 作れなかったときと再開できなかったときは、次の操作でもう一度試せる。
   * @returns {Promise<boolean>} 音を出せる状態（AudioContext が running）になれば true。
   *   ブラウザが AudioWorklet に対応していない、作るのに失敗した、再開できなかったときは false。
   */
  async start() {
    if (this.failed) return false;
    try {
      if (!this.ctx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass || !("audioWorklet" in AudioContextClass.prototype)) {
          this.failed = true;
          return false;
        }
        this.ctx = new AudioContextClass({ sampleRate: 48000, latencyHint: "interactive" });
        this.connected = this.connect();
      }
      // iOS の Safari は、操作の中で resume しないと鳴らないので、読み込みを待つ前に呼ぶ。
      const resumed = this.ctx.state === "running" ? null : this.ctx.resume().catch(e => console.warn(e));
      await this.connected; // つなぎ終わる前にもう一度呼ばれたときも、ここで待つ
      await resumed;
      this.ready = this.ctx.state === "running";
      return this.ready;
    } catch (e) {
      console.warn(e);
      this.ctx?.close().catch(() => {}); // 読み込みに失敗したものは使えないので、次は作り直す
      this.ctx = null;
      return false;
    }
  }
  /**
   * AudioWorklet を読み込んでつなぐ（start() から 1 回だけ呼ぶ）。
   * @returns {Promise<void>}
   */
  async connect() {
    await this.ctx.audioWorklet.addModule(new URL("./audio-worklet.js", import.meta.url));
    this.node = new AudioWorkletNode(this.ctx, "e500-sound", { outputChannelCount: [2] });
    this.node.port.onmessage = e => (this.level += (e.data - this.level) * 0.05);
    this.node.connect(this.ctx.destination);
    this.set(this.volume, this.muted);
  }
  /**
   * 音を出せる状態か（start() が成功し、AudioContext が running）。
   * @returns {boolean}
   */
  get running() {
    return this.ready && this.ctx?.state === "running";
  }
  /**
   * 音量を決める。start() の前に呼んでもよい（つないだときに反映する）。
   * @param {number} volume 音量（0〜1）。
   * @param {boolean} muted true で無音（音量は残る）。
   */
  set(volume, muted) {
    this.volume = volume;
    this.muted = muted;
    this.node?.port.postMessage({ volume: muted ? 0 : volume });
  }
  /**
   * 本体を進める速さの倍率。溜まっている音が目標の量に戻るよう、最大 2% だけ変える（Windows 版の AudioPace.cs）。
   * 音は本体の時間で作るので、高さは変わらない。
   * @returns {number} 0.98〜1.02。音を出していなければ 1。
   */
  get pace() {
    if (!this.running) return 1;
    return 1 + Math.max(-0.02, Math.min(0.02, ((Target - this.level) / Target) * 0.05));
  }
  /**
   * 波形を AudioWorklet へ送る。音を出せない状態や、空の波形なら何もしない。
   * samples の ArrayBuffer は AudioWorklet へ移すので、送ったあとは使えない。
   * @param {Int16Array} samples 48kHz・16 ビットの波形（Core.audio() の戻り値）。
   */
  push(samples) {
    if (this.running && samples.length) this.node.port.postMessage({ samples }, [samples.buffer]);
  }
  /**
   * 鳴らしている音を、録画にも分ける（音を消している間は無音になる）。
   * @returns {{track: MediaStreamTrack, close: () => void} | null} track：音のトラック、close：分けるのをやめる関数。
   *   音を出せない状態なら null。
   */
  tap() {
    if (!this.running) return null;
    const output = this.ctx.createMediaStreamDestination();
    this.node.connect(output);
    return { track: output.stream.getAudioTracks()[0], close: () => this.node.disconnect(output) };
  }
  /** AudioWorklet に溜まっている、まだ鳴らしていない波形を捨てる（リセットや早送りのとき）。 */
  flush() {
    this.node?.port.postMessage({ flush: true });
  }
}
