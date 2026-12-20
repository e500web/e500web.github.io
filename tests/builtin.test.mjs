// 内蔵の本体（ROM を使わない BuiltinCore）の BASIC・機械語の呼び出し・状態の保存を Node で確かめる。
// 期待する表示は、実機の ROM で出るもの。使い方：node tests/builtin.test.mjs
import createE500 from "../docs/e500core.js";
import { CpuHz } from "../docs/js/core.js";
import { KeyInput, Codes } from "../docs/js/keyboard.js";
import { plan, Runner } from "../docs/js/loader.js";
import { Disk } from "../docs/js/disk.js";
import { coreMaker } from "./cores.mjs";

let failed = false;
/**
 * 結果を 1 行出す。
 * @param {string} what 確かめたこと。
 * @param {any} got 出たもの。
 * @param {any} want 出るはずのもの。
 */
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(
    ok ? "ok  " : "FAIL",
    what,
    ok ? "" : `\n     出た ${JSON.stringify(got)}\n     期待 ${JSON.stringify(want)}`,
  );
  failed ||= !ok;
}

const mod = await createE500();
const makeCore = coreMaker(mod);
const disk = new Disk(mod, { changed() {}, saved() {} });
let core = makeCore();
disk.mount(core);
const input = new KeyInput(() => core);

const sec = s => input.run(Math.round(CpuHz * s));
/** 画面の 4 行（右の空白を除く）。 */
const rows = () =>
  [0, 1, 2, 3].map(r => String.fromCharCode(...core.screen.text.subarray(r * 40, r * 40 + 40)).trimEnd());
/** 1 行打って、終わるまで進める。 @param {string} line @param {number} [wait=1] */
function type(line, wait = 1) {
  input.paste(line + "\n");
  while (!input.idle) sec(0.1);
  sec(wait);
}
/** 画面を消してから 1 行を直接実行し、その行の後に出た行を返す。 @param {string} line @param {number} [wait] */
function direct(line, wait) {
  type("CLS");
  type(line, wait);
  return rows().filter(r => r && r !== ">" && r !== line && r !== ">" + line);
}
/** プログラムを読み込む。 @param {string[]} lines */
function program(lines) {
  const runner = new Runner({
    core,
    input,
    disk,
    notify() {},
    fail: e => check("読み込み", e.message, ""),
  });
  runner.start(
    plan("A.BAS", new TextEncoder().encode(lines.join("\r\n") + "\r\n"), {
      run: false,
    }),
  );
  while (runner.busy) {
    runner.tick();
    sec(0.05);
  }
}
/** プログラムを RUN して、画面の行を返す。 @param {string[]} lines @param {number} [wait] */
function run(lines, wait = 3) {
  program(["1 CLS", ...lines]);
  type("RUN", wait);
  return rows().filter(r => r && r !== ">");
}
const trimmed = list => list.map(r => r.trim());

sec(2);
for (const [line, want] of [
  ["PRINT 1/3*3", "1"],
  ["PRINT 2^0.5", "1.414213562"],
  ["PRINT 10/3", "3.333333333"],
  ["PRINT 1E12*1E12", "1E+24"],
  ['PRINT "A"+CHR$ 66+MID$ ("XCDX",2,2)', "ABCD"],
  ['PRINT HEX$ 255;VAL "&H10"', "FF 16"],
  ['PRINT USING "###.##";3.14159', "3.14"],
])
  check(line, trimmed(direct(line)), [want]);
check("直接の式", trimmed(direct("2+3*4")), ["14"]);
check("エラーの文", trimmed(direct("PRINT 1/0")), ["Division by Zero"]);

check(
  "FOR・GOSUB・DATA・ON ERROR",
  trimmed(
    run([
      "10 FOR I=1 TO 3:READ A:S=S+A:NEXT I",
      "20 GOSUB *SHOW:ON ERROR GOTO 90",
      "30 X=1/0",
      '40 PRINT "NEXT":END',
      "50 *SHOW",
      "60 PRINT S:RETURN",
      "70 DATA 10,20,30",
      '90 PRINT "ERL";ERL:RESUME 40',
    ]),
  ),
  ["60", "ERL 30", "NEXT"],
);
check(
  "配列と文字列",
  trimmed(run(["10 DIM A(2,2),B$(3)*5", '20 A(1,2)=7:B$(1)="ABCDEFG"', "30 PRINT A(1,2);B$(1);LEN B$(1)"])),
  ["7 ABCDEFG 7"],
);

program(['10 A$=INKEY$ :IF A$="" GOTO 10', '20 PRINT "GOT"']);
type("RUN", 1);
input.tap(Codes.A);
sec(1);
check("INKEY$", rows().includes("GOT"), true);

program(['10 INPUT "N=";N:PRINT N*2']);
type("RUN", 1);
type("21");
check(
  "INPUT",
  rows().some(r => r.trim() === "42"),
  true,
);

program([
  '10 OPEN "X:T.DAT" FOR OUTPUT AS #1:PRINT #1,"A":PRINT #1,123:CLOSE #1',
  '20 OPEN "X:T.DAT" FOR INPUT AS #1:INPUT #1,A$,N:CLOSE #1',
  "30 CLS:PRINT A$;N+1",
]);
type("RUN", 4);
check("ファイル", trimmed(rows().filter(r => r && r !== ">")), ["A", "124"]);

// 機械語：IOCS の 1 文字表示（装置 0、命令 0Dh）で「Z」を出して戻る。
type("POKE &HBFE03,&H1A,&HFD,&H0B,0,&H1,0:CALL &HFFFD8", 3);
const base = 0xbfc00 - 0x100;
const code = [0x30, 0xcc, 0xd6, 0x00, 0x30, 0xcc, 0xd7, 0x00, 0x09, 0x0d, 0x08, 0x5a, 0x05, 0xe8, 0xff, 0x0f, 0x07];
core.write(base, Uint8Array.from(code));
check(
  "機械語から IOCS",
  direct("CALL &H" + base.toString(16).toUpperCase()).some(r => r.includes("Z")),
  true,
);
check("まねていない入口は呼ばれていない", [...core.missed], []);

// 実行の途中で何度も保存し、新しい本体に戻しても、済んだ文をやり直さずに続きから動く。
const steps = [
  "10 CLEAR:FOR I=1 TO 300:S=S+I:NEXT I",
  '20 OPEN "X:Q.DAT" FOR OUTPUT AS #1:FOR I=1 TO 12:PRINT #1,I*I:NEXT I:CLOSE #1',
  '30 OPEN "X:Q.DAT" FOR INPUT AS #1:FOR I=1 TO 12:INPUT #1,N:T=T+N:NEXT I:CLOSE #1',
  '40 CLS:WAIT 30:PRINT S;T:PAUSE "P":BEEP 1,5,9:WAIT 0:PRINT "END";I',
];
for (const every of [0.07, 0.5]) {
  program(steps);
  input.paste("RUN\n");
  while (!input.idle) sec(0.02);
  let restored = true;
  for (let t = 0; t < 30; t += every) {
    sec(every);
    const state = core.snapshot(),
      old = core;
    core = makeCore();
    disk.mount(core);
    restored &&= core.restore(state);
    old.dispose();
  }
  check(`${every} 秒ごとに戻せる`, restored, true);
  check("続きから動く", trimmed(rows().filter(r => r && r !== ">")), ["45150  650", "P", "END 13"]);
  // 割り込みが元に戻っていて、キーが打てる
  check("打てる", trimmed(direct("PRINT 1+1")), ["2"]);
}

console.log(failed ? "FAILED" : "all passed");
process.exit(failed ? 1 : 0);
