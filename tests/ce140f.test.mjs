// ポケットディスク（native/ce140f.cpp）と、本体の状態の保存の間を Node で確かめる。
// ROM は使わない：CPU は JP C0000 で回り続け、試験が 11 ピンの線を直接動かして、ディスクに命令を送る。
// 使い方：node tests/ce140f.test.mjs
import createE500 from "../docs/e500core.js";
import { Core, CpuHz } from "../docs/js/core.js";
import { Disk } from "../docs/js/disk.js";

let failed = false;
/**
 * 結果を 1 行出す。
 * @param {string} what 確かめたこと。 @param {boolean} ok 合っていたか。 @param {any} [detail] 一緒に出すもの。
 */
function check(what, ok, detail = "") {
  console.log(ok ? "ok  " : "FAIL", what, detail);
  failed ||= !ok;
}

const mod = await createE500();
const rom = new Uint8Array(256 * 1024);
rom.set([0x02, 0x00, 0x00], 0); // C0000: JP C0000
rom.set([0x00, 0x00, 0x0c], 0x3fffd); // リセットで C0000 から
const saved = [];
const disk = new Disk(mod, { changed() {}, saved: names => saved.push(...names) });
/** ディスクをつないだ、新しい本体。 */
function fresh() {
  const core = new Core(mod, rom, 32);
  disk.mount(core);
  return core;
}
let core = fresh();

// ---- 11 ピンの線（内部 RAM の I/O）
const Scr = 0xfd,
  Eol = 0xf3,
  Eoh = 0xf4,
  Eil = 0xf5,
  Eih = 0xf6;
let x = 0,
  busy = 0,
  data = 0;
/** 線を変えて、少し進める。 @param {number} nx X @param {number} nb BUSY @param {number} [nd] データの 4 ビット */
function lines(nx, nb, nd = data) {
  [x, busy, data] = [nx, nb, nd];
  const io = mod._e500_view(core.handle, 1);
  mod.HEAPU8[io + Scr] = x ? 0x10 : 0;
  mod.HEAPU8[io + Eol] = busy ? 0x40 : 0;
  mod.HEAPU8[io + Eoh] = data & 15;
  core.run(60);
}
const ack = () => (core.imem()[Eil] & 0x80) !== 0;
const sum = bytes => bytes.reduce((s, v) => (s + v) & 255, 0);
/**
 * 命令を送って、返事を受け取る。
 * @param {number[]} packet 命令（足し算の検査のバイトは、ここで付ける）。
 * @param {boolean} [more] 前の命令の続き（機器番号を送らない）。
 * @returns {number[]} 返事。
 */
function send(packet, more = false) {
  packet = [...packet, sum(packet)];
  if (!more) {
    lines(0, 0);
    core.run(200);
    lines(1, 0);
    for (let i = 0; i < 8; i++) {
      const bit = ((0x41 >> i) & 1) << 2; // 機器番号 41h
      lines(1, 0, bit);
      lines(1, 1, bit);
      lines(1, 0, bit);
    }
    lines(0, 0);
    core.run(10000);
  }
  for (const v of packet) {
    lines(0, 1, v & 15);
    lines(0, 0, v & 15);
    lines(0, 1, v >> 4);
    lines(0, 0, v >> 4);
  }
  core.run(52000);
  const nibbles = [];
  for (;;) {
    for (let waited = 0; !ack() && waited < 4000; waited += 50) core.run(50);
    if (!ack()) break;
    nibbles.push(core.imem()[Eih] >> 4);
    lines(0, 1);
    lines(0, 0);
  }
  const out = [];
  for (let i = 0; i + 1 < nibbles.length; i += 2) out.push(nibbles[i] | (nibbles[i + 1] << 4));
  return out;
}
/** 名前を 8.3 の 12 文字にする。 @param {string} name */
const name12 = name => {
  const [base, ext = ""] = name.split(".");
  return [...(base.padEnd(8) + "." + ext.padEnd(3))].map(c => c.charCodeAt(0));
};
/** ファイルを開く。 @param {string} name @param {number} mode 1 読む、2 書く @param {number} handle */
const open = (name, mode, handle) => send([3, 0, 0, ...name12(name), mode, handle]);
const text = name => new TextDecoder().decode(disk.read(name)?.bytes ?? new Uint8Array());
const encode = s => [...new TextEncoder().encode(s)];
const tick = () => new Promise(done => setTimeout(done, 2));

// LOAD の途中（行を送っている間）は保存しない。戻すと、ファイルの読む位置がなくなるので。
disk.write("PROG.BAS", new TextEncoder().encode("10 A=1\r\n20 B=2\r\n30 C=3\r\n"));
open("PROG.BAS", 1, 1);
send([0x12]);
check("LOAD の途中は保存しない", core.snapshot() === null);
// 本体を作り直して前と同じ番地になっても、前の本体の転送の記録は使わない
const handles = new Set();
let reused = false;
for (let i = 0; i < 8 && !reused; i++) {
  handles.add(core.handle);
  core.dispose();
  core = fresh();
  reused = handles.has(core.handle);
  if (reused) core.run(CpuHz * 2); // 前の本体が転送を見たときより、サイクル数を進める
  open("PROG.BAS", 1, 1);
  send([0x12]);
  if (core.snapshot() !== null) break;
}
check("作り直した本体（同じ番地）でも、LOAD の途中は保存しない", reused && core.snapshot() === null);
core.dispose();
core = fresh();
open("PROG.BAS", 1, 1);
send([0x12]);
core.run(CpuHz * 2);
check("1 秒より長く止まった LOAD は、保存できる", core.snapshot() !== null);

// OPEN … FOR OUTPUT は、CLOSE までは前の中身を残す（保存のたびに空にしない）。
await tick();
send([4, 1]); // LOAD の転送を閉じる（残っていると、保存そのものが断られて、試験にならない）
disk.write("DATA.TXT", new TextEncoder().encode("OLD DATA\r\n"));
open("DATA.TXT", 2, 2);
check("書くために開いたまま、保存できる", core.snapshot() !== null);
check(
  "書くために開いても、保存で前の中身は消えない",
  text("DATA.TXT") === "OLD DATA\r\n",
  JSON.stringify(text("DATA.TXT")),
);
send([4, 2]);
disk.write("KEEP.TXT", new TextEncoder().encode("KEEP ME\r\n"));
open("KEEP.TXT", 2, 4);
disk.mount(core);
check(
  "ディスクをつなぎ直しても、前の中身は消えない",
  text("KEEP.TXT") === "KEEP ME\r\n",
  JSON.stringify(text("KEEP.TXT")),
);

// PRINT # で書いているファイルを、保存のときに「SAVE したもの」と知らせない。
core.dispose();
core = fresh();
await tick();
saved.length = 0;
open("LOG.TXT", 2, 3);
send([0x15, 3]);
send([...encode("X\r\n"), 0], true);
// 続けて SAVE ,A をする（最後の命令が SAVE になる）
open("B.BAS", 2, 1);
send([0x16]);
send(encode("10 END\r\n"), true);
send([0x16]);
send([0x1a], true);
await tick();
saved.length = 0;
core.snapshot();
await tick();
check("PRINT # のファイルは、保存しても SAVE と知らせない", saved.length === 0, saved);

core.dispose();
console.log(failed ? "FAILED" : "all passed");
process.exit(failed ? 1 : 0);
