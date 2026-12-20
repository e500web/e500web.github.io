// SPDX-License-Identifier: GPL-2.0-or-later
// 本体の音（48kHz）を鳴らす AudioWorklet。メインスレッドから届いた波形を順に出す。
// Windows 版の AudioOutput.cs と同じく、少し溜めてから鳴らし始め、直流分を除いて音量を掛ける。

/**
 * 本体の音を鳴らす AudioWorklet のプロセッサー（名前は "e500-sound"）。
 *
 * audio.js の Sound が AudioWorkletNode として作り、port にメッセージを送る。
 * - `{ samples: Int16Array }`：48kHz・16 ビットの波形を後ろに足す。
 * - `{ volume: number }`：音量（0 で無音、ふだんは 0.5）。
 * - `{ flush: true }`：溜まっている波形を捨てる。
 *
 * こちらからは、溜まっているサンプルの数（number）をときどき送る。
 */
class E500Sound extends AudioWorkletProcessor {
  /**
   * 1 秒分のリングバッファーを用意し、port のメッセージを受けるようにする。
   * 溜まった分が上限（0.15 秒分）を超えたら、古い分から捨てる。
   */
  constructor() {
    super();
    this.ring = new Float32Array(48000); // 1 秒分
    this.read = 0;
    this.write = 0;
    this.count = 0;
    this.max = 48000 * 0.15; // これより溜まったら古い分を捨てる
    this.start = 48000 * 0.04; // これだけ溜まってから鳴らし始める（コマの遅れで途切れないように）
    this.playing = false;
    this.previous = 0; // 直流分を除くための、1 つ前の波形と出力
    this.filtered = 0;
    this.blocks = 0;
    this.volume = 0.5;
    this.port.onmessage = e => {
      const message = e.data;
      if (message.volume !== undefined) {
        this.volume = message.volume;
        return;
      }
      if (message.flush) {
        this.read = this.write = this.count = 0;
        this.playing = false;
        return;
      }
      const samples = message.samples;
      for (let i = 0; i < samples.length; i++) {
        this.ring[this.write] = samples[i] / 32768;
        this.write = (this.write + 1) % this.ring.length;
        if (this.count < this.ring.length) this.count++;
        else this.read = (this.read + 1) % this.ring.length;
      }
      while (this.count > this.max) {
        this.read = (this.read + 1) % this.ring.length;
        this.count--;
      }
    };
  }
  /**
   * 出力の1区切り分を、溜まった波形から埋める（ブラウザの音声スレッドが呼ぶ）。
   * 足りなくなったら、また溜まるまで、最後の高さのまま待つ（直流分を除くので、静かに無音へ戻る）。
   * 最初のチャンネルに書いたものを、ほかのチャンネルにも写す。
   * @param {Float32Array[][]} inputs 入力（使わない）。
   * @param {Float32Array[][]} outputs 出力。outputs[0] の各チャンネルに書く。
   * @returns {boolean} いつも true（止めずに鳴らし続ける）。
   */
  process(inputs, outputs) {
    const out = outputs[0][0];
    if (this.count >= this.start) this.playing = true;
    for (let i = 0; i < out.length; i++) {
      let sample = this.previous;
      if (this.playing && this.count > 0) {
        sample = this.ring[this.read];
        this.read = (this.read + 1) % this.ring.length;
        this.count--;
      } else this.playing = false;
      this.filtered = 0.995 * (this.filtered + sample - this.previous);
      this.previous = sample;
      out[i] = this.filtered * this.volume;
    }
    if (++this.blocks % 4 === 0) this.port.postMessage(this.count);
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}
registerProcessor("e500-sound", E500Sound);
