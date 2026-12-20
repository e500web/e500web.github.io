// 本体が起動し、BASIC の直接計算ができるかを Node で確かめる。
import createE500 from "../docs/e500core.js";
import { CpuHz } from "../docs/js/core.js";
import { modeOf } from "../docs/js/loader.js";
import { KeyInput, Codes } from "../docs/js/keyboard.js";
import { coreMaker } from "./cores.mjs";

const mod = await createE500();
const core = coreMaker(mod, process.argv[2])();
const input = new KeyInput(() => core);

/**
 * 液晶の 240×32 ドットを文字の絵にする（点灯は #、消灯は .）。
 * @param {import("../docs/js/core.js").Core} core 本体。
 * @returns {string} 32 行（各行の右端の . と、最後の空行は省く）。
 */
export function art(core) {
  const p = core.pixels();
  let s = "";
  for (let y = 0; y < 32; y++) {
    let line = "";
    for (let x = 0; x < 240; x++) line += p[y * 240 + x] ? "#" : ".";
    s += line.replace(/\.+$/, "") + "\n";
  }
  return s.replace(/\n+$/, "");
}
/**
 * キー入力を進めながら s 秒分（CpuHz × s サイクル）実行する。
 * @param {number} s 秒。
 */
const sec = s => input.run(Math.round(CpuHz * s));
const t0 = performance.now();
sec(2);
console.log("boot", (performance.now() - t0).toFixed(0), "ms for 2 s");
console.log(art(core));
if (!(modeOf(core) & 2)) input.tap(Codes.BASIC);
sec(1);
input.paste("PRINT 1+2\n");
while (!input.idle) sec(0.1);
sec(0.5);
console.log(art(core));
const t1 = performance.now();
sec(10);
console.log("speed", (10000 / (performance.now() - t1)).toFixed(1), "x real time");
