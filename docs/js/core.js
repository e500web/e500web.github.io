// SPDX-License-Identifier: GPL-2.0-or-later
// エミュレーションコア（e500core.wasm）1台分。Windows 版の Core.cs にあたる。
import { tr } from "./lang.js";

/** CPU のクロック（コアが数えるサイクルの速さ）。 */
export const CpuHz = 768000;
/** 液晶のドット数：横 240、縦 32。 */
export const Width = 240,
  Height = 32;

/** e500_reg の番号のうち、REGNAME の REG_P（PS と PC を合わせた、実行中の番地）。 */
export const RegP = 9;

/**
 * エミュレーションコア（wasm の Machine）1台を包むクラス。e500_* 関数を呼び、wasm のメモリとの受け渡しをする。
 *
 * 使い終わったら {@link Core#dispose} で wasm 側の本体とバッファーを放す。
 * 本体を動かすのは {@link Core#run}（ふつうは keyboard.js の KeyInput.run を通す）。
 */
export class Core {
  /**
   * ROM を wasm のメモリへ写して本体を作り、液晶と音のバッファーを wasm 側に取る。
   * 384KB の ROM で機種コード（末尾から 15 バイト目）が 3（PC-E500S）でなければ、内蔵 RAM は 64KB 以上にする。
   * @param {object} mod createE500() で作ったモジュール
   * @param {Uint8Array} rom 256KB または 384KB の ROM
   * @param {number} ramKB 内蔵 RAM の容量（KB）
   * @throws {Error} ROM が 256KB でも 384KB でもないとき、本体を作れない（RAM の容量が正しくないなど）とき、
   *   wasm のメモリが取れないとき。
   */
  constructor(mod, rom, ramKB = 32) {
    this.mod = mod;
    if (rom.length !== 256 * 1024 && rom.length !== 384 * 1024)
      throw new Error(tr("ROM は 256KB か 384KB のファイルにしてください。", "The ROM must be a 256KB or 384KB file."));
    this.romKB = rom.length / 1024;
    this.romModel = rom[rom.length - 15];
    const standardKB = this.romKB === 384 && this.romModel !== 3 ? 64 : 32;
    if (standardKB === 64 && ramKB < 64) ramKB = 64;
    const romPtr = this.alloc(rom.length);
    mod.HEAPU8.set(rom, romPtr);
    this.handle = mod._e500_create_config(romPtr, rom.length, ramKB, 0);
    mod._free(romPtr);
    if (!this.handle) throw new Error(tr("エミュレータを初期化できません。", "Could not start the emulator."));
    this.buf = this.alloc(Width * Height);
    this.audioCap = 16384;
    this.audioBuf = this.alloc(this.audioCap * 2);
  }
  /**
   * wasm のメモリを n バイト取る。使い終わったら mod._free で返すこと。
   * @param {number} n バイト数。
   * @returns {number} wasm のメモリの番地（HEAPU8 の添え字）。
   * @throws {Error} 取れなかったとき（「メモリが足りません。」）。
   */
  alloc(n) {
    const ptr = this.mod._malloc(n);
    if (!ptr) throw new Error(tr("メモリが足りません。", "Out of memory."));
    return ptr;
  }
  /**
   * 本体の実行の外で、ディスクの開いたファイルを書き出すことのある働き（保存、リセット、つなぎ直し、捨てる）をする。
   * OUTPUT で開いただけのファイルは書き出さず（元の中身を残す）、書き出したファイルを SAVE とは知らせない（disk.js）。
   * @template T
   * @param {() => T} work 働き。
   * @returns {T} work の戻り値。
   */
  outside(work) {
    const { mod } = this;
    mod._e500_disk_hold(this.handle, 1);
    mod.diskOutside = true;
    try {
      return work();
    } finally {
      mod.diskOutside = false;
      if (this.handle) mod._e500_disk_hold(this.handle, 0);
    }
  }
  /** wasm 側の本体とバッファーを放す。2 度目からは何もしない。放したあとは、ほかのメソッドを呼ばないこと。 */
  dispose() {
    if (!this.handle) return;
    this.outside(() => {
      this.mod._e500_transfer_forget(this.handle);
      this.mod._e500_destroy(this.handle);
      this.handle = 0; // 捨てたあとは、ディスクの保持を戻さない
    });
    this.mod._free(this.buf);
    this.mod._free(this.audioBuf);
  }
  /**
   * 内蔵 RAM の容量。
   * @returns {number} KB。
   */
  get internalKB() {
    return this.mod._e500_capacity(this.handle, 0);
  }
  /**
   * RAM カードの容量（今は作るときにいつも 0 を渡すので 0）。
   * @returns {number} KB（なしは 0）。
   */
  get cardKB() {
    return this.mod._e500_capacity(this.handle, 1);
  }
  /**
   * cycles サイクル実行する。
   * 最後の命令の分だけ cycles より少し多く進むことがある（進んだ分は {@link Core#cycles} の差で分かる）。
   * @param {number} cycles 実行するサイクル数（整数に切り捨てる。0〜10240000）。
   * @throws {RangeError} cycles が範囲の外のとき。
   */
  run(cycles) {
    if (this.mod._e500_run(this.handle, cycles | 0) !== 0) throw new RangeError(`run(${cycles})`);
  }
  /**
   * 本体を作ってから、または最後に reset() してから実行したサイクル数（リセットで 0 に戻る）。
   * restore() のあとは、読み込んだ状態のサイクル数から数える。
   * @returns {number}
   */
  get cycles() {
    return Number(this.mod._e500_cycles(this.handle));
  }
  /**
   * CPU のレジスタの値を読む。
   * @param {number} id レジスタの番号（コアの REGNAME。9 は REG_P＝実行中の番地）。
   * @returns {number} 符号なしの値。
   */
  reg(id) {
    return this.mod._e500_reg(this.handle, id) >>> 0;
  }
  /**
   * 1 電源 OFF、2 HALT。
   * @returns {number} 上のビットの組み合わせ。
   */
  get status() {
    return this.mod._e500_status(this.handle);
  }
  /**
   * 本体のキーを押す・離す（キー入力の待ち行列を通さずに、すぐ）。
   * @param {number} code キーコード（行×8＋ビット。keyboard.js の Codes）。
   * @param {boolean} down true で押す、false で離す。
   */
  key(code, down) {
    this.mod._e500_key(this.handle, code >> 3, code & 7, down ? 1 : 0);
  }
  /** 本体のキーをすべて離す。 */
  release() {
    this.mod._e500_release_keys(this.handle);
  }
  /**
   * リセットボタンを押したのと同じにする（CPU・液晶・キー・音などを初期化する）。
   * @param {boolean} [clear=false] true なら内蔵 RAM も消す。false なら RAM は残る。
   */
  reset(clear = false) {
    this.outside(() => this.mod._e500_reset(this.handle, clear ? 1 : 0));
  }
  /**
   * 表示シンボル（index 0：BUSY・RUN・PRO など）。
   * @param {number} index 表示シンボルのバイトの番号（0〜7。casedraw.js の Legends の byte）。
   * @returns {number} そのバイトの点灯ビット。範囲の外や、液晶が消えているときは 0。
   */
  symbols(index) {
    return this.mod._e500_symbols(this.handle, index);
  }
  /**
   * 240×32 ドット（1 なら点灯）。
   * @param {Uint8Array} [out] 書き込む先（Width×Height バイト、左上から横に並ぶ）。省けば新しく作る。
   * @returns {Uint8Array} out。
   */
  pixels(out = new Uint8Array(Width * Height)) {
    this.mod._e500_pixels(this.handle, this.buf);
    out.set(this.mod.HEAPU8.subarray(this.buf, this.buf + Width * Height));
    return out;
  }
  /**
   * 前に呼んでから点いていた時間の割合（0〜255）。点滅で出す灰色もこの濃さになる。
   * @param {Uint8Array} [out] 書き込む先（Width×Height バイト、左上から横に並ぶ）。省けば新しく作る。
   * @returns {Uint8Array} out。
   */
  duty(out = new Uint8Array(Width * Height)) {
    this.mod._e500_pixels_duty(this.handle, this.buf);
    out.set(this.mod.HEAPU8.subarray(this.buf, this.buf + Width * Height));
    return out;
  }
  /**
   * 前に呼んでから、液晶の走査で行が選ばれたときに点いていた割合（0〜255）。実機に近い残像（afterimage.js）に使う。
   * @param {Uint8Array} [out] 書き込む先（Width×Height バイト、左上から横に並ぶ）。省けば新しく作る。
   * @returns {Uint8Array} out。
   */
  scan(out = new Uint8Array(Width * Height)) {
    this.mod._e500_pixels_scan(this.handle, this.buf);
    out.set(this.mod.HEAPU8.subarray(this.buf, this.buf + Width * Height));
    return out;
  }
  /**
   * 作られた音（48kHz、16 ビット）をすべて取り出す。取り出した分はコアから消える。
   * @returns {Int16Array} 波形（溜まっていなければ長さ 0）。
   */
  audio() {
    const parts = [];
    let total = 0;
    for (;;) {
      const count = this.mod._e500_audio(this.handle, this.audioBuf, this.audioCap);
      if (count <= 0) break;
      const first = this.audioBuf >> 1;
      parts.push(this.mod.HEAP16.slice(first, first + count));
      total += count;
      if (count < this.audioCap) break;
    }
    if (parts.length === 1) return parts[0];
    const all = new Int16Array(total);
    let at = 0;
    for (const part of parts) {
      all.set(part, at);
      at += part.length;
    }
    return all;
  }
  /**
   * メモリを length バイト読む。LCD の I/O には触れず、メモリの中身をそのまま読む。
   * @param {number} address 読み始める番地（0〜FFFFFh）。
   * @param {number} length バイト数（1 以上で、address + length が 100000h 以下）。
   * @returns {Uint8Array} 読んだバイト列。
   * @throws {Error} 範囲が正しくないとき（「アドレスが範囲外です。」）。
   */
  dump(address, length) {
    const ptr = this.alloc(Math.max(1, length));
    try {
      if (!this.mod._e500_dump(this.handle, address, ptr, length))
        throw new Error(tr("アドレスが範囲外です。", "The address is out of range."));
      return this.mod.HEAPU8.slice(ptr, ptr + length);
    } finally {
      this.mod._free(ptr);
    }
  }
  /**
   * メモリに data を書く。範囲がすべて RAM（内蔵 RAM か RAM カード）のときだけ書き、
   * 一部でも RAM 以外なら何も書かない。data が空なら何もしない。
   * @param {number} address 書き始める番地（0〜FFFFFh）。
   * @param {Uint8Array} data 書くバイト列。
   * @throws {Error} 範囲に RAM 以外の領域が含まれるとき、または範囲が正しくないとき。
   */
  write(address, data) {
    if (data.length === 0) return;
    const ptr = this.alloc(data.length);
    try {
      this.mod.HEAPU8.set(data, ptr);
      if (!this.mod._e500_write(this.handle, address, ptr, data.length)) {
        const range = `${hex5(address)}-${hex5(address + data.length - 1)}`;
        throw new Error(
          tr(
            `${range} は RAM 以外の領域を含むため書き込めません。`,
            `Cannot write to ${range}: part of it is not RAM.`,
          ),
        );
      }
    } finally {
      this.mod._free(ptr);
    }
  }
  /**
   * CPU の内部 RAM（256 バイト）を読む。
   * @returns {Uint8Array} 256 バイト。
   */
  imem() {
    const ptr = this.alloc(256);
    try {
      this.mod._e500_imem(this.handle, ptr);
      return this.mod.HEAPU8.slice(ptr, ptr + 256);
    } finally {
      this.mod._free(ptr);
    }
  }
  /**
   * CPU の内部 RAM の at から data を書く（e500_debug_write_imem。I/O の EFh からは書けない）。
   * @param {number} at 書き始める番地（0〜EEh）。
   * @param {ArrayLike<number>} data 書くバイト（1 バイト以上、at + 長さが EFh 以下）。
   * @throws {Error} 範囲が正しくないとき（「内部 RAM に書き込めません。」）。
   */
  writeImem(at, data) {
    const ptr = this.alloc(data.length);
    try {
      this.mod.HEAPU8.set(data, ptr);
      if (!this.mod._e500_debug_write_imem(this.handle, at, ptr, data.length))
        throw new Error(tr("内部 RAM に書き込めません。", "Could not write to the CPU's internal RAM."));
    } finally {
      this.mod._free(ptr);
    }
  }
  /**
   * いま状態を保存してよいか（CPU のエラー中、CE-140F の転送中などは不可）。
   * @returns {boolean}
   */
  get canSnapshot() {
    return this.mod._e500_can_save(this.handle) !== 0;
  }
  /**
   * 状態をバイト列にする（できなければ null）。canSnapshot と違い、ディスクのファイルを開いたままでもできる
   * （読み込んだあとは、閉じたことになる）。
   * @returns {Uint8Array | null} 状態のデータ（e500_state_size バイト）。保存できない状態なら null。
   */
  snapshot() {
    const size = this.mod._e500_state_size(),
      ptr = this.alloc(size);
    try {
      const saved = this.outside(() => this.mod._e500_save_open(this.handle, ptr, size));
      return saved ? this.mod.HEAPU8.slice(ptr, ptr + size) : null;
    } finally {
      this.mod._free(ptr);
    }
  }
  /**
   * snapshot() で作った状態を読み込む。不正なデータや別の ROM の状態、CE-140F の転送中などは何も変えない。
   * 読み込むと、内蔵 RAM の容量も状態に記録されたものになる。
   * @param {Uint8Array} data 状態のデータ。
   * @returns {boolean} 読み込めたら true。読み込めなかったら false（本体はそのまま）。
   */
  restore(data) {
    const ptr = this.alloc(data.length);
    try {
      this.mod.HEAPU8.set(data, ptr);
      return this.mod._e500_load(this.handle, ptr, data.length) !== 0;
    } finally {
      this.mod._free(ptr);
    }
  }
  /**
   * 別の版の ROM で作った状態から、RAM の中身を引き継ぐ。読み込んでからリセットするので、ROM は RAM を残したまま
   * 起動し直す。作ったばかりの本体に使う（形が合わなければ、何も変えない）。
   * @param {Uint8Array} data 状態のデータ。
   * @returns {boolean} 引き継いだら true。
   */
  adopt(data) {
    const own = this.snapshot();
    if (!own || own.length !== data.length) return false;
    // 状態の終わりの 16 バイトの前半が、ROM の容量とチェックサム（native/machine.cpp の SnapshotV5）。
    // ここをこの ROM のものにすると、コアが受け付ける。
    const renamed = data.slice(),
      at = own.length - 16;
    renamed.set(own.subarray(at, at + 8), at);
    if (!this.restore(renamed)) return false;
    this.reset(false);
    return true;
  }
}

/**
 * 番地を 16 進 5 桁の文字列にする（大文字、0 埋め）。
 * @param {number} v 数（符号なし 32 ビットとして扱う。5 桁を超えればそのまま長くなる）。
 * @returns {string} たとえば 0xBA000 なら "BA000"。
 */
export function hex5(v) {
  return (v >>> 0).toString(16).toUpperCase().padStart(5, "0");
}
