// SPDX-License-Identifier: GPL-2.0-or-later
// 仮想のポケットディスク（X:）。コアの CE-140F に、Emscripten のメモリ上のフォルダ /x をディスクとしてつなぐ。
import { tr } from "./lang.js";

/** ディスクにするフォルダ（Emscripten の MEMFS の中。ページを閉じると消えるので、ui/saving.js が IndexedDB に写す）。 */
const Folder = "/x";
/** 本体に LOAD させるために、loader.js が一時的に置くファイルの名前。一覧にも知らせにも出さない。 */
export const LentName = "_LOADING.BAS";
/** コアが書き込みの途中で使う一時ファイルの名前の終わり（native/ce140f.cpp の write）。 */
const Temporary = ".ce140f-tmp";
/** 1つのファイルの大きさの上限（native/ce140f.cpp の MaxFile）。 */
const MaxFile = 1024 * 1024;
/** SAVE のデータを書く CE-140F のコマンド（FF：中間コードと機械語、FE：文字の形）。 */
const SaveCommands = ["FF", "FE"];
/** 所有者の書き込みの許可。外れていれば、本体の SET で保護したファイル。 */
const OwnerWrite = 0o200;
/** e500_disk_status のビットのうち、最後のコマンドのエラー。 */
const StatusError = 8;
/** トレースの記録の上限（16KB）に、最後の 1 行と終端を足した大きさ。 */
const TraceSize = 16384 + 1024;

/**
 * 仮想のポケットディスク1枚。中身は本体（Core）を作り直しても残る。
 *
 * コアがフォルダを書き換えるときは、どれも FS.rename・FS.unlink・FS.chmod を通る。そこに割り込んで、
 * 変わったファイルと、本体の SAVE で書かれたファイルを知らせる。
 */
export class Disk {
  /**
   * 空のディスクを作る。
   * @param {object} mod createE500() で作ったモジュール。
   * @param {{changed: (names: string[]) => void, saved: (names: string[]) => void}} events
   *   changed：中身が変わったファイルの名前（消えたものも）。saved：本体の SAVE・SAVE M で書かれたファイルの名前。
   *   どちらも、コアの実行が終わってから呼ぶ。
   */
  constructor(mod, events) {
    this.mod = mod;
    this.events = events;
    this.changedNames = new Set();
    this.savedNames = new Set();
    this.timer = 0;
    this.filling = false; // fill() の間は、変わったことを知らせない
    this.trace = mod._malloc(TraceSize);
    /** @type {import("./builtin/files.js").Files | null} 内蔵の本体のファイルの働き（ROM で動く本体なら null）。 */
    this.files = null;
    mod.FS.mkdir(Folder);
    this.watch();
  }
  /** FS の書き換えに割り込む。 */
  watch() {
    const { FS } = this.mod;
    const { rename, unlink, chmod } = FS;
    const nameIn = path => (typeof path === "string" && path.startsWith(Folder + "/") ? path.slice(3) : null);
    FS.rename = (from, to) => {
      rename(from, to);
      this.note(nameIn(to));
      if (!from.endsWith(Temporary)) this.note(nameIn(from));
      else if (!this.files && !this.mod.diskOutside && SaveCommands.includes(this.command()))
        this.savedNames.add(nameIn(to));
    };
    FS.unlink = path => {
      unlink(path);
      this.note(nameIn(path));
    };
    FS.chmod = (path, ...rest) => {
      chmod(path, ...rest);
      this.note(nameIn(path));
    };
  }
  /**
   * 変わったファイルを覚え、コアの実行が終わったら知らせる。
   * @param {string | null} name ファイルの名前（null なら何もしない）。
   */
  note(name) {
    if (!name || name === LentName || this.filling) return;
    this.changedNames.add(name);
    this.timer ||= setTimeout(() => {
      this.timer = 0;
      const changed = [...this.changedNames],
        saved = [...this.savedNames];
      this.changedNames.clear();
      this.savedNames.clear();
      if (changed.length) this.events.changed(changed);
      if (saved.length) this.events.saved(saved);
    });
  }
  /**
   * まだ知らせていない、変わったファイルの名前を取り出す（状態と一緒に保存するとき。あとからは知らせない）。
   * @returns {string[]}
   */
  takeChanged() {
    const names = [...this.changedNames];
    this.changedNames.clear();
    return names;
  }
  /**
   * いま処理しているディスクのコマンドの番号（トレースの最後の CMD の行から読む）。
   * @returns {string | undefined} 16 進 2 桁。
   */
  command() {
    const length = this.mod._e500_disk_trace(this.handle, this.trace, TraceSize);
    const text = String.fromCharCode(...this.mod.HEAPU8.subarray(this.trace, this.trace + length).slice(-1024));
    return text.match(/CMD ([0-9A-F]{2})(?![\s\S]*CMD )/)?.[1];
  }
  /**
   * 本体にディスクをつなぐ。本体を作るたびに呼ぶ。内蔵の本体は、コアの CE-140F を通さずにフォルダを読み書きする。
   * @param {import("./core.js").Core} core 本体。
   * @throws {Error} つなげないとき。
   */
  mount(core) {
    this.files = core.builtin ? core.files : null;
    if (this.files) {
      this.files.closeAll();
      this.files.saved = name => {
        this.savedNames.add(name);
        this.note(name);
      };
      return;
    }
    const size = Folder.length + 1,
      path = this.mod._malloc(size);
    this.mod.stringToUTF8(Folder, path, size);
    const ok = core.outside(() => this.mod._e500_disk_mount(core.handle, path, 0));
    this.mod._free(path);
    if (!ok) throw new Error(tr("ポケットディスクをつなげません。", "Could not connect the pocket disk."));
    this.handle = core.handle;
  }
  /**
   * ディスクにあるファイルの一覧（名前の順）。
   * @returns {{name: string, size: number, protect: boolean}[]} protect：本体の SET で保護してあるか。
   */
  list() {
    const { FS } = this.mod;
    return FS.readdir(Folder)
      .filter(name => ![".", "..", LentName].includes(name) && !name.endsWith(Temporary))
      .sort()
      .map(name => {
        const { size, mode } = FS.stat(`${Folder}/${name}`);
        return { name, size, protect: !(mode & OwnerWrite) };
      });
  }
  /**
   * ファイルを読む。
   * @param {string} name ディスクの中の名前。
   * @returns {{bytes: Uint8Array, protect: boolean} | null} なければ null。
   */
  read(name) {
    const file = this.list().find(f => f.name === name);
    return file ? { bytes: this.mod.FS.readFile(`${Folder}/${name}`), protect: file.protect } : null;
  }
  /**
   * ファイルを入れる（同じ名前のファイルは置き換える）。
   * @param {string} name ディスクの中の名前（8.3 形式の大文字）。
   * @param {Uint8Array} bytes 中身。
   * @param {boolean} [protect=false] 保護するか。
   * @throws {Error} 1MB を超えるとき。
   */
  write(name, bytes, protect = false) {
    if (bytes.length > MaxFile)
      throw new Error(
        tr(`${name} は 1MB を超えるので、ディスクに入れられません。`, `${name} is over 1MB and cannot go on the disk.`),
      );
    const path = `${Folder}/${name}`;
    if (this.mod.FS.analyzePath(path).exists) this.mod.FS.chmod(path, 0o644); // 保護したままでは書けない
    this.mod.FS.writeFile(path, bytes);
    this.mod.FS.chmod(path, protect ? 0o444 : 0o644);
  }
  /**
   * 中身をすべて files に置き換える（保存してあったものを戻すとき。変わったことは知らせない）。
   * @param {[string, {bytes: Uint8Array, protect: boolean}][]} files 名前と中身の組。
   */
  fill(files) {
    this.filling = true;
    try {
      for (const { name } of this.list()) this.remove(name);
      for (const [name, { bytes, protect }] of files) this.write(name, bytes, protect);
    } finally {
      this.filling = false;
    }
  }
  /**
   * 本体に LOAD させるファイルを一時的に置く（takeBack() で片付ける）。
   * @param {Uint8Array} bytes 中身。
   */
  lend(bytes) {
    this.mod.FS.writeFile(`${Folder}/${LentName}`, bytes);
  }
  /** lend() で置いたファイルがあれば消す。 */
  takeBack() {
    if (this.mod.FS.analyzePath(`${Folder}/${LentName}`).exists) this.remove(LentName);
  }
  /**
   * ディスクがコマンドを受け取るたびに変わる数（動いているかを見分けるのに使う）。
   * @returns {number}
   */
  get activity() {
    if (this.files) return this.files.activity;
    return this.mod._e500_disk_trace(this.handle, this.trace, TraceSize);
  }
  /**
   * 最後のコマンドがエラーになったか（ファイルがない、など）。
   * @returns {boolean}
   */
  get failed() {
    if (this.files) return this.files.failed;
    return (this.mod._e500_disk_status(this.handle) & StatusError) !== 0;
  }
  /**
   * ファイルを消す。
   * @param {string} name ディスクの中の名前。
   */
  remove(name) {
    this.mod.FS.unlink(`${Folder}/${name}`);
  }
}
