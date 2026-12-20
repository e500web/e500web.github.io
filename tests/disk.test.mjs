// 仮想のポケットディスク（X:）を Node で確かめる：SAVE・LOAD、ダウンロードするファイルの見分け、名前の直し方。
// 使い方：node tests/disk.test.mjs [ROM ファイル]（なければ内蔵の本体）
import { readFileSync } from "node:fs";
import createE500 from "../docs/e500core.js";
import { Core, CpuHz } from "../docs/js/core.js";
import { KeyInput, Codes } from "../docs/js/keyboard.js";
import { savedBasic } from "../docs/js/basicram.js";
import { plan, Runner } from "../docs/js/loader.js";
import { Disk } from "../docs/js/disk.js";
import { coreMaker } from "./cores.mjs";

let failed = false;
/**
 * 結果を 1 行出す。
 * @param {string} what 確かめたこと。
 * @param {boolean} ok 合っていたか。
 * @param {any} [detail] 一緒に出すもの。
 */
function check(what, ok, detail = "") {
  console.log(ok ? "ok  " : "FAIL", what, detail);
  failed ||= !ok;
}

const mod = await createE500();
const makeCore = coreMaker(mod, process.argv[2]);
const changed = [],
  saved = [];
const disk = new Disk(mod, { changed: names => changed.push(...names), saved: names => saved.push(...names) });
let core = makeCore();
disk.mount(core);
const input = new KeyInput(() => core);
/**
 * s 秒分進め、ディスクの知らせ（setTimeout）も届かせる。
 * @param {number} s 秒。
 */
async function sec(s) {
  for (let i = 0; i < s * 20; i++) input.run(Math.round(CpuHz / 20));
  await new Promise(done => setTimeout(done, 1));
}
/**
 * 本体のキーで 1 行打ち、終わるまで待つ。
 * @param {string} line 打つ行。
 * @param {number} [wait=5] 打ち終わってから待つ秒数。
 */
async function type(line, wait = 5) {
  input.paste(line + "\n");
  while (!input.idle) await sec(0.1);
  await sec(wait);
}
/**
 * BASIC のプログラムを入れる。
 * @param {string} source ソース。
 */
async function program(source) {
  const runner = new Runner({ core, input, disk, notify() {}, fail: e => check("読み込み", false, e.message) });
  runner.start(plan("A.BAS", new TextEncoder().encode(source), { run: false }));
  while (runner.busy) {
    runner.tick();
    await sec(0.05);
  }
}
/** saved に入っている名前を取り出して空にする。 */
const taken = () => saved.splice(0).join(" ");
const text = name => new TextDecoder().decode(disk.read(name)?.bytes ?? new Uint8Array());

await sec(2);
await program('10 PRINT "HELLO"\r\n20 END\r\n');
const before = savedBasic(core);
await type('SAVE "TEST"');
check("SAVE はドライブ名がなければ X: に入り、知らせる", taken() === "TEST.BAS", disk.list());
check("SAVE の中身は RAM のプログラムと同じ", Buffer.compare(disk.read("TEST.BAS").bytes, before) === 0);
check("本体の状態を保存できる", core.canSnapshot);
await type('SAVE "X:TEXT",A');
check("SAVE ,A も知らせる", taken() === "TEXT.BAS", JSON.stringify(text("TEXT.BAS")));
await type('SAVE M "X:MEM",&BE000,&BE0FF');
const bin = disk.read("MEM.BIN") ?? disk.read("MEM");
check("SAVE M も知らせる", /^MEM/.test(taken()) && bin?.bytes.length === 16 + 256, bin?.bytes.length);

await type('OPEN "X:DATA.TXT" FOR OUTPUT AS #2');
await type('PRINT #2,"ABC"');
await type("CLOSE #2");
check("PRINT # のファイルは入るが、SAVE としては知らせない", text("DATA.TXT").startsWith("ABC") && taken() === "");
await type('COPY "X:TEST.BAS" TO "X:COPY.BAS"');
check("COPY も SAVE としては知らせない", !!disk.read("COPY.BAS") && taken() === "");
changed.length = 0;
await type('KILL "X:COPY.BAS"');
check("KILL を知らせる", !disk.read("COPY.BAS") && changed.includes("COPY.BAS"), changed);
changed.length = 0;
await type('SET "X:TEST.BAS","P"');
check("SET の保護を知らせる", disk.read("TEST.BAS").protect && changed.includes("TEST.BAS"));

core.dispose();
core = makeCore();
disk.mount(core);
await sec(2);
await program("10 END\r\n");
await type('LOAD "TEST"');
check("本体を作り直しても LOAD できる", Buffer.compare(savedBasic(core) ?? new Uint8Array(), before) === 0);
disk.write("PC.BAS", new TextEncoder().encode('10 PRINT "HELLO"\n20 END\n'));
await type('LOAD "X:PC.BAS"', 8);
check("PC から入れたテキストを LOAD できる", Buffer.compare(savedBasic(core) ?? new Uint8Array(), before) === 0);

// ファイルを開いたままでも、状態を保存できる。戻すと、ファイルは閉じている。
await type('OPEN "X:OPEN.TXT" FOR OUTPUT AS #3');
const state = core.snapshot();
check("ファイルを開いたまま保存できる", core.canSnapshot === !!core.builtin && state !== null);
await type('PRINT #3,"STILL OPEN"');
core.snapshot();
// 内蔵の本体は、書きかけの中身を状態のほうに入れる
if (!core.builtin) check("状態を保存すると、書きかけの中身もファイルに入る", text("OPEN.TXT").startsWith("STILL OPEN"));
await type('PRINT #3,"AND MORE"');
await type("CLOSE #3");
check("保存しても、開いているファイルはそのまま使える", /^STILL OPEN\s+AND MORE/.test(text("OPEN.TXT")));
check("戻せる", core.restore(state) && core.canSnapshot);
check("RAM のプログラムも戻る", Buffer.compare(savedBasic(core) ?? new Uint8Array(), before) === 0);
core.dispose();

// ROM の版が変わっても、RAM を引き継げる。状態の終わりから 16 バイト目からの 8 バイト（ROM の名札）を変えて、別の版の代わりにする。
// 内蔵の本体の状態は、その後ろに JavaScript の側の状態（長さは終わりから 8 バイト目）が付く。
core = makeCore();
disk.mount(core);
const tail = core.builtin ? 8 + new DataView(state.buffer).getUint32(state.length - 8, true) : 0;
state[state.length - tail - 16] ^= 1;
check("別の版の状態は、そのままでは戻せない", !core.restore(state));
check("別の版の状態から引き継ぐ", core.adopt(state));
await sec(3);
if (!core.builtin) input.tap(Codes.BASIC); // ROM は、BASIC に入るまでプログラムの場所を戻さない
await sec(2);
check("プログラムが残る", Buffer.compare(savedBasic(core) ?? new Uint8Array(), before) === 0);
await program('10 PRINT "AFTER"\r\n');
check("引き継いだあとも読み込める", savedBasic(core)?.length > 20);
core.dispose();

// 保存してあったものを戻すときは、知らせない。
changed.length = 0;
disk.fill([["A.TXT", { bytes: new Uint8Array(3), protect: true }]]);
disk.fill([["B.TXT", { bytes: new Uint8Array(4), protect: false }]]);
await new Promise(done => setTimeout(done, 5));
check("中身をすべて置き換える", disk.list().length === 1 && disk.read("B.TXT") && !changed.length, changed);

console.log(failed ? "FAILED" : "all passed");
process.exit(failed ? 1 : 0);
