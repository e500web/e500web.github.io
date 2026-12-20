// 試験で使う本体を作る。ROM のファイルがなければ、内蔵の本体（ROM を使わない）にする。
import { readFileSync } from "node:fs";
import { BuiltinCore } from "../docs/js/builtin/machine.js";
import { Core } from "../docs/js/core.js";

/**
 * 本体を作る関数を返す。
 * @param {object} mod createE500() で作ったモジュール。
 * @param {string} [romPath] ROM のファイル（なければ内蔵の本体）。
 * @returns {(ramKB?: number) => import("../docs/js/core.js").Core}
 */
export function coreMaker(mod, romPath) {
  if (!romPath) return (ramKB = 256) => new BuiltinCore(mod, ramKB);
  const rom = new Uint8Array(readFileSync(romPath));
  return (ramKB = 256) => new Core(mod, rom, ramKB);
}
