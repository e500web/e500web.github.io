// 読み込みの手順（テキストの BAS、保存形式の BAS、BIN）を確かめる。ROM のファイルを渡さなければ、内蔵の本体で動かす。
// node tests/loader.test.mjs [ROM]
import { existsSync, readFileSync } from "node:fs";
import createE500 from "../docs/e500core.js";
import { CpuHz } from "../docs/js/core.js";
import { KeyInput, Codes } from "../docs/js/keyboard.js";
import { plan, planRerun, planReserve, Runner, modeOf } from "../docs/js/loader.js";
import { freeBytes, largest, machineCodeArea, savedBasic, unreadableProgram } from "../docs/js/basicram.js";
import { put3, readHeader, savedMemory } from "../docs/js/bin.js";
import { basicText, restoreTargets } from "../docs/js/basictext.js";
import { Disk } from "../docs/js/disk.js";
import { MaxProgramBytes, packProgram, unpackProgram } from "../docs/js/share.js";
import { coreMaker } from "./cores.mjs";

const games = new URL("../../pc-e500_games/", import.meta.url),
  hasGames = existsSync(games);
if (!hasGames) console.log("skip pc-e500_games がないので、ゲームを使う 2・3・4 は確かめない");
const ramKB = +(process.env.RAM_KB ?? 256);
console.log(`internal RAM ${ramKB}KB`);
const mod = await createE500();
const makeCore = coreMaker(mod, process.argv[2]);
const disk = new Disk(mod, { changed() {}, saved() {} });
let failures = 0;
/**
 * 結果を 1 行出し、失敗なら数える。
 * @param {any} ok 真なら成功。
 * @param {string} what 何を確かめたか。
 */
const check = (ok, what) => {
  console.log((ok ? "ok   " : "FAIL ") + what);
  if (!ok) failures++;
};

/**
 * 本体を 1 台作り、2 秒動かして起動させる。
 * @returns {{core: import("../docs/js/core.js").Core, input: import("../docs/js/keyboard.js").KeyInput,
 *   runner: import("../docs/js/loader.js").Runner, notes: string[], sec: (s: number) => void}}
 *   notes：手順が知らせた文（エラーは "ERROR " で始まる）。sec：s 秒分実行する関数。
 */
function machine() {
  const core = makeCore(ramKB);
  disk.mount(core);
  const input = new KeyInput(() => core);
  const notes = [];
  const ctx = { core, input, disk, notify: m => notes.push(m), fail: e => notes.push("ERROR " + e.message) };
  const runner = new Runner(ctx);
  const sec = s => input.run(Math.round(CpuHz * s));
  sec(2);
  return { core, input, runner, notes, sec };
}
/**
 * 手順を始め、終わるまで 0.05 秒ずつ進める。
 * @param {ReturnType<typeof machine>} m machine() で作った本体。
 * @param {object[]} steps plan()・planReserve() の手順。
 * @param {number} [limit=900] 待つ時間の上限（本体の秒）。
 * @returns {number} かかった時間（本体の秒、0.05 秒単位）。
 */
function runPlan(m, steps, limit = 900) {
  m.runner.start(steps);
  let t = 0;
  while (m.runner.busy && t < limit) {
    m.runner.tick();
    m.sec(0.05);
    t += 0.05;
  }
  return t;
}
/**
 * 液晶で点いているドットの数。
 * @param {import("../docs/js/core.js").Core} core 本体。
 * @returns {number}
 */
const lit = core => core.pixels().reduce((a, b) => a + b, 0);
/**
 * 読み込みの知らせにエラーがあるか。
 * @param {ReturnType<typeof machine>} m 本体。
 * @returns {boolean}
 */
const failed = m => m.notes.some(n => n.startsWith("ERROR"));
/**
 * 液晶の 4 行（8 ドットずつ）ごとの、点いているドットの数。
 * @param {import("../docs/js/core.js").Core} core 本体。
 * @returns {number[]} 4 つの数（上の行から）。
 */
export function text(core) {
  // 画面の行に何か点いているか（行ごとの点の数）。
  const p = core.pixels();
  const rows = [];
  for (let r = 0; r < 4; r++) {
    let n = 0;
    for (let y = r * 8; y < r * 8 + 8; y++) for (let x = 0; x < 240; x++) n += p[y * 240 + x];
    rows.push(n);
  }
  return rows;
}

// 1. テキストの BAS を打ち込んで実行する。
{
  const m = machine();
  const src = new TextEncoder().encode('10 FOR I=1 TO 3\n20 PRINT I*I\n30 NEXT I\n40 A$="OK":PRINT A$\n');
  const t = runPlan(m, plan("T.BAS", src));
  m.sec(1);
  check(!m.runner.busy && !failed(m), `text BAS loaded and run in ${t.toFixed(2)} s emulated: ${m.notes.join(" / ")}`);
  check(modeOf(m.core) & 2, "back at RUN mode");
}
// 2. ゲームのテキスト BAS（STARRUN.BAS）。
if (hasGames) {
  const m = machine();
  const src = new Uint8Array(readFileSync(new URL("BASIC/StarRunner/STARRUN.BAS", games)));
  const t0 = performance.now();
  const t = runPlan(m, plan("STARRUN.BAS", src));
  m.sec(2);
  const wall = (performance.now() - t0) / 1000;
  check(
    !m.runner.busy && !failed(m),
    `STARRUN.BAS: ${t.toFixed(1)} s emulated, ${wall.toFixed(2)} s wall: ${m.notes.join(" / ")}`,
  );
  check(lit(m.core) > 800, `STARRUN shows its title (${lit(m.core)} dots lit)`);
  // 保存形式を取り出して、別の本体に直接入れる。
  const imem = m.core.imem();
  m.input.tap(Codes["ON/BRK"]);
  m.sec(1);
  const at = imem[0xcb] | (imem[0xcc] << 8) | (imem[0xcd] << 16);
  const head = m.core.dump(at, 0x1c),
    used = head[0x16] | (head[0x17] << 8) | (head[0x18] << 16);
  const saved = restoreTargets(m.core.dump(at + 0x22, used - 0x22)); // 実行して書き換わった飛び先は戻す
  check(
    saved[0] === 0xff && saved[1] === 0 && saved[2] === 0 && saved[3] === 0,
    `saved image ${saved.length} bytes from TEXT block at ${at.toString(16)}`,
  );
  const fromRam = savedBasic(m.core);
  check(
    fromRam && fromRam.length === saved.length && fromRam.every((b, i) => b === saved[i]),
    "savedBasic gives the same image",
  );
  const packed = await packProgram(saved),
    back = await unpackProgram(packed);
  check(
    back.length === saved.length && back.every((b, i) => b === saved[i]),
    `packed for the URL: ${saved.length} bytes -> ${packed.length} characters`,
  );
  const unpacked = async size =>
    unpackProgram(await packProgram(new Uint8Array(size))).then(
      b => b.length,
      e => e.message,
    );
  check((await unpacked(MaxProgramBytes)) === MaxProgramBytes, "the largest program comes out of the URL");
  for (const size of [MaxProgramBytes + 1, 64 << 20])
    check(/1MB/.test(await unpacked(size)), `${size} bytes in the URL are refused`);
  const m2 = machine();
  runPlan(m2, plan("STARRUN.BAS", saved));
  m2.sec(2);
  check(
    !failed(m2) && lit(m2.core) > 800,
    `saved BAS straight into RAM and running (${lit(m2.core)} dots): ${m2.notes.join(" / ")}`,
  );
  const again = savedBasic(m2.core);
  check(
    again && again.length === saved.length && again.every((b, i) => b === saved[i]),
    "the loaded program reads back the same",
  );
  check(savedBasic(machine().core) === null, "no program: savedBasic is null");
  // テキストにして打ち直すと、同じ中間コードになる。実行して書き換わった飛び先も戻る。
  const { text, lost } = basicText(again);
  const m3 = machine();
  runPlan(m3, plan("STARRUN.BAS", new TextEncoder().encode(text), { run: false }));
  const typed = savedBasic(m3.core);
  check(
    lost === 0 && typed && typed.length === saved.length && typed.every((b, i) => b === saved[i]),
    `saved as text (${text.length} characters) and loaded again: the same program`,
  );
  // 機械語の範囲を BIN にする。
  const bin = savedMemory(m3.core, 0xb9000, 0xb90ff, 0xb9010),
    header = readHeader(bin);
  check(
    header?.start === 0xb9000 && header.length === 0x100 && header.exec === 0xb9010,
    "a range of memory as a BIN with the SAVE M header",
  );
  check(readHeader(savedMemory(m3.core, 0xb9000, 0xb9000, null))?.exec === null, "a BIN without a run address");
}
// 3. BIN（機械語エリアを確保してから CALL）。
for (const [file, seconds] of !hasGames
  ? []
  : [
      ["Assembler/KamiHikou/KAMIHIKO.BIN", 3],
      ["Assembler/NineBox/NINEBOX.BIN", 3],
      ["Assembler/PokeRacer/POKERACE.BIN", 3],
    ]) {
  const m = machine();
  const bin = new Uint8Array(readFileSync(new URL(file, games)));
  const t = runPlan(m, plan(file.split("/").pop(), bin));
  m.sec(seconds);
  const area = machineCodeArea(m.core);
  check(!failed(m), `${file}: ${t.toFixed(1)} s emulated, area ${area?.start.toString(16)}: ${m.notes.join(" / ")}`);
  check(lit(m.core) > 1000, `${file}: game screen shown (${lit(m.core)} dots lit)`);
}
// 4. 機械語のゲームが動いている最中に、次の BIN を読み込む（リセットしてから読む）。
if (hasGames) {
  const m = machine();
  runPlan(m, plan("POKERACE.BIN", new Uint8Array(readFileSync(new URL("Assembler/PokeRacer/POKERACE.BIN", games)))));
  m.sec(3);
  const racer = lit(m.core);
  m.notes.length = 0;
  const t = runPlan(
    m,
    plan("NINEBOX.BIN", new Uint8Array(readFileSync(new URL("Assembler/NineBox/NINEBOX.BIN", games)))),
  );
  m.sec(3);
  const now = lit(m.core);
  check(
    m.notes.some(n => n.includes("リセット")) && !failed(m),
    `loading over a running game resets first (${t.toFixed(1)} s): ${m.notes.join(" / ")}`,
  );
  check(Math.abs(now - 1750) < 150 && now !== racer, `NINEBOX shown after POKERACE (${racer} -> ${now} dots lit)`);
}
// 5. 機械語エリアの確保（reserve=）。
{
  const m = machine();
  const src = new TextEncoder().encode('10 PRINT "AREA";PEEK &HBFD1A\n');
  runPlan(m, plan("R.BAS", src, { run: true, call: null, reserve: 0x1000 }));
  m.sec(1);
  const area = machineCodeArea(m.core);
  check(
    !failed(m) && area?.size === 0x1000 && area.start === 0xbec00,
    `BAS with reserve=1000: area ${area?.start.toString(16)} ${area?.size.toString(16)}h: ${m.notes.join(" / ")}`,
  );
  check(savedBasic(m.core) !== null, "the program is still there after reserving");
  m.notes.length = 0;
  runPlan(m, planReserve(0x2400));
  m.sec(0.5);
  check(
    machineCodeArea(m.core)?.size === 0x2400 && !failed(m),
    `reserve only: ${machineCodeArea(m.core)?.size.toString(16)}h`,
  );
  runPlan(m, planReserve(0x1000));
  check(machineCodeArea(m.core)?.size === 0x2400, "reserve only does not shrink the area");
  runPlan(m, plan("R.BAS", src, { run: false, reserve: 0 }));
  m.sec(0.5);
  check(
    machineCodeArea(m.core)?.size === 0 && savedBasic(m.core) !== null,
    `reserve=0 gives it back (${machineCodeArea(m.core)?.size}), program kept`,
  );
  // 打ち込んだ命令を途中で捨てても（起動直後の取りこぼしの代わり）、打ち直して確保する。
  m.notes.length = 0;
  m.runner.start(planReserve(0x1800));
  let dropped = false;
  for (let t = 0; m.runner.busy && t < 60; t += 0.05) {
    m.runner.tick();
    if (!dropped && m.input.queue.length > 20) {
      m.input.clear();
      dropped = true;
    }
    m.sec(0.05);
  }
  check(
    dropped && machineCodeArea(m.core)?.size === 0x1800 && !failed(m),
    `typed keys dropped once, retyped: ${machineCodeArea(m.core)?.size.toString(16)}h: ${m.notes.join(" / ")}`,
  );
  m.notes.length = 0;
  runPlan(m, planReserve(0x40000));
  check(
    m.notes.some(n => n.startsWith("ERROR") && n.includes("いちばん大きくて")),
    `too large is refused: ${m.notes.join(" / ")}`,
  );
}
// 6. 長いプログラム、小文字とカナ、読み込めない行、BASIC でないファイル。
{
  const lines = Array.from(
    { length: 800 },
    (_, i) => `${i * 10 + 10} IF A9=209 THEN PRINT "VALUE IS ";A*209:GOTO ${i * 10 + 10}`,
  );
  const source = lines.join("\r\n") + "\r\n",
    encode = text => new TextEncoder().encode(text);
  /** RAM のプログラムのテキスト（なければ ""）。 */
  const now = m => (savedBasic(m.core) ? basicText(savedBasic(m.core)).text : "");
  const m = machine();
  const seconds = runPlan(m, plan("BIG.BAS", encode(source), { run: false }));
  check(!failed(m) && now(m) === source, `800 lines, ${source.length} bytes, all the same (${seconds.toFixed(0)} s)`);

  const letters = '10 PRINT "Hello ｱｲｳ"\r\n20 REM Note\r\n';
  m.input.tap(Codes.KANA); // カナの入力のままでも読み込める
  m.input.tap(Codes.CAPS);
  m.sec(1);
  runPlan(m, plan("L.BAS", encode("\uFEFF" + letters.replace("10", "no number\n\n10") + "30\r\n\x1a"), { run: false }));
  check(!failed(m) && now(m) === letters, `small letters and kana: ${JSON.stringify(now(m))} ${m.notes.at(-1)}`);

  // 動いているプログラムを止めて読み込む。
  for (const [what, running] of [
    ["PRINT loop", '10 PRINT "A"\n20 GOTO 10\n'],
    ["INPUT", "10 INPUT A\n20 GOTO 10\n"],
    ["open file", '10 OPEN "X:T.TXT" FOR OUTPUT AS #2\n20 PRINT #2,"A"\n30 GOTO 30\n'],
  ])
    for (const [form, next] of [
      ["text", encode(letters)],
      ["saved form", savedBasic(m.core)],
    ]) {
      const other = machine();
      runPlan(other, plan("RUN.BAS", encode(running)));
      other.sec(2);
      runPlan(other, plan("NEXT.BAS", next, { run: false }));
      check(!failed(other) && now(other) === letters, `${form} over a running ${what}: ${other.notes.join(" / ")}`);
      other.core.dispose();
    }

  // 電源を切ったあとでも読み込める。
  m.input.tap(Codes.OFF);
  m.sec(2);
  runPlan(m, plan("OFF.BAS", encode("10 END\n"), { run: false }));
  check(
    !failed(m) && now(m) === "10 END\r\n",
    `loaded after OFF: ${m.notes.at(-1)} ${JSON.stringify(now(m).slice(0, 60))}`,
  );

  m.notes.length = 0;
  runPlan(m, plan("LONG.BAS", encode(`10 PRINT 1\n20 A$="${"x".repeat(300)}"\n30 END\n`)));
  check(
    m.notes.at(-1).startsWith("ERROR") && m.notes.at(-1).includes(" 20 "),
    `a line too long: ${m.notes.join(" / ")}`,
  );
  m.notes.length = 0;
  runPlan(m, plan("AFTER.BAS", encode(letters), { run: false }));
  check(!failed(m) && now(m) === letters, "and the next file loads");
  check(
    disk.list().every(f => f.name === "T.TXT"),
    `no temporary file is left: ${JSON.stringify(disk.list())}`,
  );

  const zip = Uint8Array.from({ length: 20000 }, (_, i) => (i * 7919) & 255);
  const damaged = savedBasic(m.core).slice(0, -3);
  for (const [name, bytes] of [
    ["GAME.ZIP", zip],
    ["CUT.BAS", damaged],
  ]) {
    let refused = "";
    try {
      plan(name, bytes);
    } catch (e) {
      refused = e.message;
    }
    check(refused && now(m) === letters, `refused: ${refused}`);
  }
  // 64KB を超えるプログラムの、実行して書き換わった飛び先（位置の上の桁が 0 でない）。
  const big = [0xff, 0, 0, 0, 0x34, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x0d];
  const add = (n, ...body) => big.push(n >> 8, n & 255, body.length + 1, ...body, 0x0d);
  add(1, 0xfe, 0x2b, 0, 0, 0);
  for (let n = 2; n < 400; n++) add(n, ...Array(240).fill(0x41));
  const target = big.length + 0x21;
  add(400, 0x41);
  big.push(0xff);
  big.splice(0x18, 3, target >> 16, target & 255, (target >> 8) & 255);
  const back = restoreTargets(Uint8Array.from(big));
  check(
    target > 0xffff && back[0x18] === 0x1f && back[0x19] === 1 && back[0x1a] === 0x90,
    "a target beyond 64KB is restored",
  );
}
// 7. 読み込む前に止めるもの：リセットしたあとのメニュー、ROM の中でキーを待つ機械語、大きいプログラム、パスワード。
{
  const encode = text => new TextEncoder().encode(text),
    now = m => (savedBasic(m.core) ? basicText(savedBasic(m.core)).text : ""),
    small = '10 PRINT "Hello"\r\n20 END\r\n';
  const first = machine();
  runPlan(first, plan("S.BAS", encode(small), { run: false }));
  const saved = savedBasic(first.core);
  /** SAVE M の形の BIN にする。 */
  const bin = (at, ...code) => {
    const high = v => [v & 255, (v >> 8) & 255, v >> 16];
    return Uint8Array.from([0xff, 0, 6, 1, 0x10, ...high(code.length), ...high(at), 255, 255, 255, 0, 15, ...code]);
  };
  // ROM のキー入力（IOCS の装置 1、命令 43h）を待ち続ける機械語。
  const keyWait = bin(0xbe000, 0x30, 0xcd, 0xd6, 1, 0, 8, 0x80, 9, 0x43, 5, 0xe8, 0xff, 0x0f, 0x13, 0x0f);
  for (const [what, name, program, reset] of [
    ["a loop stopped by RESET", "LOOP.BAS", encode("10 GOTO 10\n"), true],
    ["INPUT stopped by RESET", "INPUT.BAS", encode("10 INPUT A\n"), true],
    ["machine code waiting for a key", "WAIT.BIN", keyWait, false],
    ["the same stopped by RESET", "WAIT.BIN", keyWait, true],
  ])
    for (const [form, next] of [
      ["text", encode(small)],
      ["saved form", saved],
      ["BIN", bin(0xbb000, 7)],
    ]) {
      const m = machine();
      runPlan(m, plan("B.BAS", encode(small), { run: false }));
      runPlan(m, plan(name, program));
      m.sec(3);
      if (reset) {
        m.input.clear();
        m.core.reset(false);
        m.sec(5);
      }
      m.notes.length = 0;
      runPlan(m, plan(form === "BIN" ? "N.BIN" : "N.BAS", next));
      m.sec(1);
      const loaded = form === "BIN" ? m.core.dump(0xbb000, 1)[0] === 7 : now(m) === small;
      m.input.tap(Codes["C-CE"]);
      m.input.paste("POKE 769024,123\n"); // BBC00h。本体がキーを受け付けるか
      m.sec(4);
      check(
        !failed(m) && loaded && m.core.dump(0xbbc00, 1)[0] === 123,
        `${form} after ${what}: ${m.notes.join(" / ")}`,
      );
      m.core.dispose();
    }

  if (ramKB === 256) {
    const big =
      Array.from({ length: 1030 }, (_, i) => `${i + 1} A$="${"ABCDEFGHIJ".repeat(20)}"`).join("\r\n") + "\r\n";
    const m = machine();
    runPlan(m, plan("BIG.BAS", encode(big), { run: false }));
    check(!failed(m) && now(m) === big, `a ${big.length}-byte text: ${m.notes.at(-1)}`);
    m.core.dispose();
    const half = machine(),
      lines = big.split("\r\n").slice(0, 520).join("\r\n") + "\r\n";
    runPlan(half, plan("HALF.BAS", encode(lines), { run: false }));
    half.notes.length = 0;
    runPlan(half, plan("N.BIN", bin(0xbb000, 7)));
    check(
      !failed(half) && now(half) === lines && machineCodeArea(half.core)?.start <= 0xbb000 && modeOf(half.core) === 2,
      `BIN with a ${lines.length}-byte program in RAM: ${half.notes.join(" / ")}`,
    );
    half.core.dispose();
  }

  // 正規 ROM は、パスワードの付いたプログラムを置き換えさせない。理由を知らせる（内蔵の本体には PASS がない）。
  first.input.paste('PASS "ABC"\n');
  first.sec(3);
  first.notes.length = 0;
  runPlan(first, plan("S.BAS", saved, { run: false }));
  check(!failed(first) || first.notes.at(-1).includes("パスワード"), `with a password: ${first.notes.join(" / ")}`);
  first.core.dispose();
}
// 8. 貼り付けの取りこぼし、ARUN の付いたプログラム、TEXT の形と電源 OFF での SAVE、プログラムではないファイル。
{
  const encode = text => new TextEncoder().encode(text),
    now = m => (savedBasic(m.core) ? basicText(savedBasic(m.core)).text : "");
  /** BASIC の PRO にして貼り付け、終わるまで進める。 */
  const paste = (m, text) => {
    if (modeOf(m.core) === 2) m.input.tap(Codes.BASIC);
    m.sec(1);
    m.input.paste(text);
    for (let t = 0; !m.input.idle && t < 900; t += 0.05) m.sec(0.05);
    m.sec(1);
  };
  // 大きいプログラムが RAM にあると、ROM は 1 行入れるたびに長く止まる。
  const big = Array.from({ length: 250 }, (_, i) => `${i + 10} A$="${"ABCDEFGHIJ".repeat(20)}"`).join("\r\n") + "\r\n",
    added = Array.from({ length: 12 }, (_, i) => `${i + 2000} B=${i + 100}\r\n`).join("");
  const m = machine();
  runPlan(m, plan("BIG.BAS", encode(big), { run: false }));
  paste(m, added);
  const want = added.split("\r\n"),
    got = now(m).split("\r\n");
  check(
    want.every(line => got.includes(line)),
    `pasted after ${big.length} bytes: missing ${want.filter(line => !got.includes(line)).join(" / ") || "nothing"}`,
  );

  // 文字の形（TEXT）と、電源を切ったあと。
  const small = '10 PRINT "KEPT"\r\n20 END\r\n';
  runPlan(m, plan("S.BAS", encode(small), { run: false }));
  m.input.tap(Codes.OFF);
  for (let t = 0; !(m.core.status & 1) && t < 20; t++) m.sec(1); // 切れ終わるまで（2.1 は 3 秒ほど）
  check(now(m) === small, "the program can be saved while the power is off");
  m.input.tap(Codes["ON/BRK"]);
  m.sec(4);
  m.core.reset(false);
  m.sec(5);
  check(now(m) === small, "and after RESET");
  runPlan(m, plan("S.BAS", encode(small), { run: false }));
  paste(m, "TEXT\n");
  m.notes.length = 0;
  if (unreadableProgram(m.core)) check(savedBasic(m.core) === null, "the text form is not saved as if it were BASIC");
  runPlan(m, plan("T.BAS", encode("10 END\n"), { run: false }));
  check(!failed(m) && now(m) === "10 END\r\n", `loaded over the text form: ${m.notes.join(" / ")}`);

  // 機械語エリアを確保すると ROM が起動し直し、ARUN の付いたプログラムが動き出す。
  runPlan(m, plan("ARUN.BAS", encode("10 ARUN\n20 INPUT A\n30 GOTO 20\n")));
  m.sec(2);
  m.notes.length = 0;
  const bin = Uint8Array.from([0xff, 0, 6, 1, 0x10, 1, 0, 0, 0, 0xb0, 0xb, 255, 255, 255, 0, 15, 7]);
  runPlan(m, plan("N.BIN", bin));
  m.sec(1);
  m.input.tap(Codes["C-CE"]);
  m.input.paste("POKE 769024,123\n");
  m.sec(4);
  check(
    !failed(m) && m.core.dump(0xbb000, 1)[0] === 7 && m.core.dump(0xbbc00, 1)[0] === 123,
    `BIN over a program with ARUN: ${m.notes.join(" / ")}`,
  );
  m.core.dispose();

  for (const [name, text] of [
    ["PAGE.BAS", "<!DOCTYPE html>\n<html>\n10 not a program\n</html>\n"],
    ["NOTES.TXT", "Notes\nbuy milk\nand bread\n10 eggs\n"],
  ]) {
    let refused = "";
    try {
      plan(name, encode(text));
    } catch (e) {
      refused = e.message;
    }
    check(refused, `refused: ${refused}`);
  }
}

// もう一度実行する：終わったプログラムと、動いている最中のプログラム。
{
  const m = machine(),
    at = 0xbb000,
    /** 実行した回数（BB100h に数える）。 */
    count = () => m.core.dump(at + 0x100, 1)[0],
    /** MV A,[BB100h] / INC A / MV [BB100h],A のあとに end を続けた BIN。 */
    counter = end => {
      const code = [0x88, 0, 0xb1, 0xb, 0x6c, 0, 0xa8, 0, 0xb1, 0xb, ...end];
      return Uint8Array.from([0xff, 0, 6, 1, 0x10, code.length, 0, 0, 0, 0xb0, 0xb, 255, 255, 255, 0, 15, ...code]);
    };
  for (const [name, end] of [
    ["finished (RETF)", [0x07]],
    ["still running (JR to itself)", [0x13, 0x02]],
  ]) {
    runPlan(m, plan("COUNT.BIN", counter(end)));
    m.sec(1);
    const first = count();
    for (let i = 0; i < 2; i++) {
      runPlan(m, planRerun(m.runner.ctx.lastCall));
      m.sec(1);
    }
    check(
      !failed(m) && m.runner.ctx.lastCall === at && count() === first + 2,
      `CALL again, ${name}: ${first} -> ${count()}`,
    );
  }
  runPlan(m, plan("B.BAS", new TextEncoder().encode("10 POKE &HBB100,PEEK &HBB100+1\n20 IF PEEK &HBB101=1 THEN 20\n")));
  m.sec(2);
  for (const loop of [0, 1]) {
    m.core.write(at + 0x101, Uint8Array.of(loop)); // 1 なら終わらない
    const first = count();
    for (let i = 0; i < 2; i++) {
      runPlan(m, planRerun(null));
      m.sec(2);
    }
    check(
      !failed(m) && count() === first + 2,
      `RUN again, ${loop ? "still running" : "finished"}: ${first} -> ${count()}`,
    );
  }
  check(m.runner.ctx.lastCall === at, "the CALL address is kept after a BASIC program is loaded");
  m.core.dispose();
}
// 9. .e500（Windows 版の「ステータス保存」の、機械語エリアと BASIC のプログラム）。
{
  /**
   * .e500 の中身を作る（Windows 版の ProgramPackage.ToBytes と同じ形）。
   * @param {number} area 機械語エリアの大きさ。
   * @param {Uint8Array} code 機械語。
   * @param {Uint8Array} basic 保存した形の BASIC（なければ空）。
   * @returns {Uint8Array}
   */
  const makePackage = (area, code, basic) => {
    const b = new Uint8Array(15 + code.length + basic.length);
    b.set([0x45, 0x35, 0x30, 0x30, 1, 0]);
    put3(b, 6, area);
    put3(b, 9, code.length);
    put3(b, 12, basic.length);
    b.set(code, 15);
    b.set(basic, 15 + code.length);
    return b;
  };
  const m = machine();
  runPlan(m, plan("P.BAS", new TextEncoder().encode("10 POKE &HBFBF0,PEEK &HBFB01\n"), { run: false }));
  const basic = savedBasic(m.core),
    code = Uint8Array.of(0x9a, 0x2a, 0x07);
  m.core.dispose();
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => v === b[i]);
  const m2 = machine();
  runPlan(m2, plan("P.E500", makePackage(0x100, code, basic)));
  m2.sec(1);
  const area = machineCodeArea(m2.core);
  check(
    !failed(m2) && area?.size === 0x100 && same(m2.core.dump(0xbfb00, 3), code) && same(savedBasic(m2.core), basic),
    `.e500 widens the area to ${area?.size.toString(16)}h, writes the code and puts the program in: ${m2.notes.join(" / ")}`,
  );
  // RUN のあとで動いた：プログラムが、書いた機械語のバイトを読んで BFBF0 に写している。
  check(m2.core.dump(0xbfbf0, 1)[0] === 0x2a, ".e500 RUNs its program after the code is written");
  // BASIC から動かすので、CALL の番地は知らせない。
  check(!m2.notes.some(n => n.includes("CALL")), `.e500 with BASIC does not tell a CALL: ${m2.notes.join(" / ")}`);
  // 今の大きさのエリアにもう一度読み込むと、省いてある終わりの 00h で、そこにあったバイトが消える。
  m2.core.write(0xbfb00, new Uint8Array(0x100).fill(0xff));
  m2.notes.length = 0;
  runPlan(m2, plan("P.E500", makePackage(0x100, code, basic), { run: false }));
  check(
    !failed(m2) && same(m2.core.dump(0xbfb00, 0x100), Uint8Array.from({ length: 0x100 }, (_, i) => code[i] ?? 0)),
    `.e500 clears what an older program left in the area: ${m2.notes.join(" / ")}`,
  );
  // 機械語だけ：BIN と同じく CALL する（9A は RETF）。
  m2.notes.length = 0;
  runPlan(m2, plan("C.E500", makePackage(0x200, code, new Uint8Array())));
  check(
    !failed(m2) && machineCodeArea(m2.core)?.size === 0x200 && same(m2.core.dump(0xbfa00, 3), code)
      && m2.notes.some(n => n.includes("CALL &HBFA00")),
    `.e500 with machine code only is CALLed: ${m2.notes.join(" / ")}`,
  );
  // 名前に .e500 がない URL（短い URL など）でも、先頭の印で .e500 と分かる。
  m2.notes.length = 0;
  runPlan(m2, plan("PROGRAM", makePackage(0x200, code, new Uint8Array()), { run: false }));
  check(!failed(m2) && m2.notes.some(n => n.includes("BFA00")), `.e500 without its name loads: ${m2.notes.join(" / ")}`);
  m2.core.dispose();
  for (const [what, bytes] of [
    ["a cut .e500", makePackage(0x100, code, basic).slice(0, -1)],
    ["code larger than its area", makePackage(2, code, new Uint8Array())],
    ["a newer version", (b => ((b[4] = 2), b))(makePackage(0x100, code, basic))],
  ]) {
    let refused = false;
    try {
      plan("X.E500", bytes);
    } catch {
      refused = true;
    }
    check(refused, `${what} is refused`);
  }
  // 1 行目が「E500 …」のテキストの BAS は、.e500 と取り違えない（行番号のない行として省く）。
  let titled = "";
  try {
    titled = `${plan("GAME.BAS", new TextEncoder().encode("E500 GAME\r\n10 PRINT 1\r\n")).length} steps`;
  } catch (e) {
    titled = e.message;
  }
  check(/steps$/.test(titled), `a text BAS whose first line is "E500 ..." loads as BASIC: ${titled}`);

  /**
   * テキストの BAS を本体に読み込ませて、保存した形を取り出す。
   * @param {string} source テキストの BAS。
   * @returns {Uint8Array}
   */
  const saved = source => {
    const m = machine();
    runPlan(m, plan("S.BAS", new TextEncoder().encode(source), { run: false }));
    const bytes = savedBasic(m.core);
    m.core.dispose();
    return bytes;
  };
  // ARUN の付いた BASIC は、エリアを確保したあとで入れるので、確保で起動し直しても動き出さない。
  // 動けば B0000（空きの中）の 55h を 0 にする。内蔵の本体は確保で起動し直さないので、ROM を渡したときに確かめられる。
  // 起動したての ROM は、初めて BASIC に入るときに RAM を整えるので、何か読み込んでから印を置く。
  const m4 = machine();
  runPlan(m4, plan("E.BAS", new TextEncoder().encode("10 END\n"), { run: false }));
  m4.core.write(0xb0000, Uint8Array.of(0x55));
  runPlan(m4, plan("A.E500", makePackage(0x100, code, saved("10 ARUN:POKE &HB0000,0\n")), { run: false }));
  m4.sec(2);
  check(
    !failed(m4) && machineCodeArea(m4.core)?.size === 0x100 && m4.core.dump(0xb0000, 1)[0] === 0x55,
    `.e500 with ARUN does not run before its code is written: ${m4.notes.join(" / ")}`,
  );
  m4.core.dispose();
  // エリアだけなら入るが、長くなる BASIC と合わせると入らないときは、何も変えずに断る（今のプログラムは残る）。
  const long = saved(Array.from({ length: 100 }, (_, i) => `${i + 10} REM ${"X".repeat(60)}\n`).join("")),
    m5 = machine();
  runPlan(m5, plan("E.BAS", new TextEncoder().encode("10 END\n"), { run: false }));
  const before = savedBasic(m5.core),
    most = largest(0, freeBytes(m5.core));
  m5.notes.length = 0;
  runPlan(m5, plan("L.E500", makePackage(most, code, long), { run: false }));
  check(
    failed(m5) && same(savedBasic(m5.core), before) && !machineCodeArea(m5.core)?.size,
    `.e500 too large with its BASIC is refused before anything changes: ${m5.notes.join(" / ")}`,
  );
  m5.core.dispose();
  // Windows 版のスモークテストが書いた .e500 があれば、それも読む。
  const desktop = new URL("../../Emulator/tests/output/package.e500", import.meta.url);
  if (existsSync(desktop)) {
    const m3 = machine();
    runPlan(m3, plan("package.e500", new Uint8Array(readFileSync(desktop)), { run: false }));
    check(
      !failed(m3) && machineCodeArea(m3.core)?.size === 0x100 && savedBasic(m3.core) !== null,
      `the Windows version's package.e500 loads: ${m3.notes.join(" / ")}`,
    );
    m3.core.dispose();
  } else console.log("skip Emulator/tests/output/package.e500 がないので、Windows 版の .e500 は読まない");
}
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
