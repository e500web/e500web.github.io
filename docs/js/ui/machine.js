// SPDX-License-Identifier: GPL-2.0-or-later
// 動かしている本体と、それにつながる画面・キー・音・読み込み。ページのどのファイルからも使う。
import { Afterimage } from "../afterimage.js";
import { Sound } from "../audio.js";
import { BuiltinCore } from "../builtin/machine.js";
import { Core } from "../core.js";
import { KeyInput } from "../keyboard.js";
import { language } from "../lang.js";
import { keysE500 } from "../layout.js";
import { Runner } from "../loader.js";
import { Screen } from "../screen.js";
import { $ } from "./dom.js";
import { notify } from "./message.js";

/** 内蔵 RAM の容量（KB）。PC-E500 の標準は 32KB だが、広く使えるように 256KB（628128 に載せ替えた本体と同じ）。 */
const RamKB = 256;

/** いまの状態。どれも起動（app.js の boot()）で決まり、それまでは null か false。 */
export const app = {
  /** エミュレーションのコア（wasm）。 */
  mod: null,
  /** @type {import("../core.js").Core | null} 本体。 */
  core: null,
  /** @type {{bytes: Uint8Array, name: string} | null} 使っている ROM（romwindow.js の loadRom() の戻り値。内蔵の本体なら null）。 */
  rom: null,
  /** @type {import("../disk.js").Disk | null} ポケットディスク（X:）。 */
  disk: null,
  /** 起動が終わったか（それまでは、本体を動かさず、操作も受け付けない）。 */
  booted: false,
  /** URL のプログラムで開いているか（状態もディスクも、この端末に保存しない）。 */
  programSession: false,
  /** 一時停止しているか。 */
  paused: false,
  /**
   * 最後に読み込んだプログラム（共有の URL や、SAVE の初めの値に使う）。
   * @type {{name: string, bytes: Uint8Array, url: string | null, options: object} | null}
   */
  lastProgram: null,
  /** このページの URL に入っていたプログラム（lastProgram にしたもの。なければ null）。ホーム画面のアイコンの案内に使う。 */
  urlProgram: null,
};

export const sound = new Sound();
/** 液晶のドットの濃さ（残像）。 */
export const afterimage = new Afterimage();
export const screen = new Screen($("lcd"), keysE500(language() === "en"));

export const input = new KeyInput(
  () => app.core,
  (name, down) => screen.setPressed(name, down),
);

export const runner = new Runner({
  get core() {
    return app.core;
  },
  get disk() {
    return app.disk;
  },
  input,
  notify: m => notify(m),
  fail: e => notify(e.message, true),
  /** RAM にある機械語を CALL する番地（LOAD の「もう一度実行」に使う。分からなければ null）。本体の状態と一緒に保存する。 */
  lastCall: null,
});

/** 使っている ROM か、内蔵の本体を作り（前の本体があれば捨て）、ディスクをつなぐ。RAM は空になる。 */
export function newCore() {
  app.core?.dispose();
  app.core = app.rom ? new Core(app.mod, app.rom.bytes, RamKB) : new BuiltinCore(app.mod, RamKB);
  app.disk.mount(app.core);
  runner.ctx.lastCall = null;
}
