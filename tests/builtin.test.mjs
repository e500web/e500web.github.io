// 内蔵の本体（ROM を使わない BuiltinCore）の BASIC・機械語の呼び出し・状態の保存を Node で確かめる。
// 期待する表示は、実機の ROM で出るもの。使い方：node tests/builtin.test.mjs
import createE500 from "../docs/e500core.js";
import { CpuHz } from "../docs/js/core.js";
import { KeyInput, Codes } from "../docs/js/keyboard.js";
import { plan, Runner } from "../docs/js/loader.js";
import { Disk } from "../docs/js/disk.js";
import { tokenize } from "../docs/js/builtin/tokenizer.js";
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

// ---- 前にあった不具合 --------------------------------------------------------------------------
/** キーでは打ちにくい字（カナ）も入った行を、打ったことにする。 @param {string} line @param {number} [wait] */
function feed(line, wait = 1) {
  core.keys.feed.push(...[...line].map(c => c.charCodeAt(0)), 13);
  sec(wait);
}
/** 機械語を B9000h に置いて呼ぶ。 @param {number[]} bytes @param {number} [wait] @returns {number} かかった実際の時間（ミリ秒）。 */
function machineCode(bytes, wait = 2) {
  core.write(0xb9000, Uint8Array.from(bytes));
  const from = performance.now();
  type("CALL &HB9000", wait);
  return performance.now() - from;
}
const alive = what => check(what, trimmed(direct("PRINT 1+1")), ["2"]);

// ページが固まっていたもの（直っていなければ、ここから先へ進まない）
for (const address of ["F0021", "F0023", "F0027"]) {
  run([`10 CALL &H${address}`], 1);
  alive(`CALL &H${address} のあとも動く`);
}
for (const vector of [0xc1234, 0xf0100]) {
  core.w24(0xbfcc6, vector);
  sec(0.5);
  check(`割り込みのベクタ ${vector.toString(16)} を戻す`, core.r24(0xbfcc6), 0xf0120);
  alive("ベクタが壊れたあとも動く");
}
program(["10 KEY 1,CHR$ 0+CHR$ 19", "20 KEY 0,CHR$ 0+CHR$ 19", "30 A$=INPUT$ 1"]);
type("RUN", 2);
check("自分を呼ぶ PF キー", core.keys.feed.length <= 256, true);
input.tap(Codes["ON/BRK"]);
sec(1);
alive("自分を呼ぶ PF キーを、ON/BRK で止める");
core.keys.feed.push(0, 19); // プロンプトで PF1
sec(1);
input.tap(Codes["ON/BRK"]);
sec(1);
alive("プロンプトでも止める");
type('KEY 1,"PRINT"', 1);
core.keys.feed.push(0, 19);
sec(1);
check("ふつうの PF キー", core.basic.editor.text, "PRINT");
type("", 1);
machineCode([0x0e, 0, 0, 0, 0x28, 0x11, 0x06]); // MV U,0：PUSHU A：JP U
check("U が 0 を下回っても 20 ビット", core.reg(7) <= 0xfffff && core.reg(9) <= 0xfffff, true);
core.reset(false);
sec(2);
alive("U が 0 を下回ったあとも、リセットで動く");
const mv = (at, v) => [0x30, 0xcc, at, v & 0xff, 0x30, 0xcc, at + 1, v >> 8];
core.w8(0xbfc96, 0); // 点ける
const slow = machineCode(
  [...mv(0xd4, 32767), ...mv(0xd8, 32767), ...mv(0xd6, 0), 0x0c, 0, 0, 0, 0x0d, 0, 0, 0, 0x08, 0, 0x09, 0x4f].concat([
    0x05, 0xe8, 0xff, 0x0f, 0x07,
  ]),
  8,
);
check("画面の外まで塗っても、待たせない", slow < 5000, true);
check("画面の中は塗る", core.screen.point(239, 31), 1);
alive("塗ったあとも動く");

// ファイルの中身がなくなるもの
type('INIT "E:4K"', 2);
check(
  "閉じるときに入りきらなければ Disk full",
  trimmed(
    run(
      [
        '10 OPEN "E:A" FOR OUTPUT AS #1:OPEN "E:B" FOR OUTPUT AS #2',
        '20 FOR I=1 TO 100:PRINT #1,"AAAAAAAAAAAAAAAAAA":PRINT #2,"BBBBBBBBBBBBBBBBBB":NEXT I',
        "30 END",
      ],
      12,
    ),
  ),
  ["Disk full in 30"],
);
type('KILL "E:*.*"', 1);
/** E: に 2 つ開いて書く。 @param {number[]} sizes 書く大きさ。 @param {number} number 1 つ目の BASIC の番号（0 は機械語）。 */
function fill(sizes, number) {
  sizes.forEach((length, i) => {
    const more = number ? { number: number + i, how: 2 } : {};
    core.files.write(core.files.openFile("E:", `F${i}         `, 3, true, more), new Uint8Array(length).fill(65));
  });
}
const sizes = () => core.files.ram.files().map(f => f.size);
fill([2000, 2000], 0);
const closing = { a: 0 };
core.fcs.command(0x10, closing);
check("機械語がすべて閉じるときも、入りきらなければ失敗", [closing.c, closing.a, sizes()], [1, 0x0c, [2000, 1280]]);
type('KILL "E:*.*"', 1);
const room = core.files.ram.limit("");
fill([255, room - 256], 1);
check("データが入りきれば、印が入らなくても失敗にしない", [core.files.closeAll(), sizes()], [null, [256, room - 256]]);
type('KILL "E:*.*"', 1);
const size = () => core.files.ram.files().find(f => f.name === "P       BAS")?.size;
program(["10 REM " + "A".repeat(200)]);
type('SAVE "E:P"', 2);
const before = size();
program(Array.from({ length: 20 }, (_, i) => `${i * 10 + 10} REM ${"B".repeat(200)}`));
check("入りきらない SAVE は Disk full", direct('SAVE "E:P"', 2), ["Disk full"]);
check("前の中身は残る", [before > 200, size()], [true, before]);

// 名前。B5h は「ｵ」、DFh は半濁点
const kana = ["\xb5\xdd.TXT", "\xca\xdf.TXT"];
for (const name of [...kana, "AAA.TXT", "ZZZ.TXT"]) disk.write(name, Uint8Array.of(65, 13, 10));
const left = () => disk.list().map(f => f.name);
feed(`KILL "X:${kana[0]}"`);
check("「ｵ」のファイルを消せる", left().includes(kana[0]), false);
feed('COPY "X:*.TXT" TO "E:*.TXT"', 2);
check("カナのファイルも写せる", core.files.ram.files().filter(f => f.name.endsWith("TXT")).length, 3);
feed('KILL "X:*.TXT"');
check(
  "カナのファイルも、まとめて消せる",
  left().filter(name => name.endsWith(".TXT")),
  [],
);
core.write(0xb9040, new TextEncoder().encode("X:A/B     TXT"));
for (const name of ["X:A/B     TXT", "X:..         ", "X:.          "]) {
  core.write(0xb9040, new TextEncoder().encode(name));
  machineCode([0x0c, 0x40, 0x90, 0x0b, 0x09, 0, 0x08, 3, 0x05, 0xe4, 0xff, 0x0f, 0x07]); // FCS 00h：作る
  alive(`機械語が ${name.trim()} を作ろうとしても動く`);
}

// IOCS 03h：装置 0 の名前を B9040h に書く
machineCode([0x30, 0xcc, 0xd6, 0, 0x30, 0xcc, 0xd7, 0, 0x0c, 0x40, 0x90, 0x0b, 0x09, 3, 0x05, 0xe8, 0xff, 0x0f, 0x07]);
check("機械語から、装置の名前を読む", String.fromCharCode(...core.dump(0xb9040, 5)), "STDO:");

// 壊れたファイルと区画
program(["10 PRINT"]);
const cut = Uint8Array.from(core.basic.program.bytes()),
  keyword = cut.lastIndexOf(0xfe);
cut.copyWithin(keyword + 1, keyword + 2); // キーワードの番号をなくして、行を 1 バイト短くする
cut[keyword - 1]--;
disk.write("CUT.BAS", cut.slice(0, -1));
type('LOAD "X:CUT.BAS"', 2);
check(
  "行がキーワードの途中で終わっていても、LIST の形にできる",
  core.basic.program.text(core.basic.program.first).startsWith("10:"),
  true,
);
core.w24(core.i24(0xcb) + 0x16, 0); // 今のプログラムの区画の、使っている大きさ
core.reset(false);
sec(2);
program(["10 PRINT 7"]);
type("CLS");
type("RUN", 2);
check("壊れた区画は、リセットで作り直す", trimmed(rows()).includes("7"), true);

// INPUT の途中で戻すと、打ちかけの文字は消える
program(["5 CLS", '10 INPUT "NAME=";A$', '20 PRINT "HI ";A$']);
type("RUN", 1);
core.keys.feed.push(65, 66);
sec(0.5);
/** いまの状態を保存して、新しい本体に戻す。 */
function reopen() {
  const state = core.snapshot();
  core.dispose();
  core = makeCore();
  disk.mount(core);
  check("INPUT の途中を戻せる", core.restore(state), true);
  sec(0.5);
}
reopen();
check("打ちかけの文字は残らない", rows()[0], "NAME=");
type("C", 1);
check("打ち直した値が入る", rows().slice(0, 2), ["NAME=C", "HI C"]);
program(["5 CLS", '6 PRINT "TOP"', "10 INPUT A,B", '20 PRINT "END"']);
type("RUN", 1);
type("123", 1);
reopen();
check("2 つ目の値を待っていたら、1 つ目の値も消す", rows(), ["TOP", "?", "", ""]);
type("7", 1);
type("8", 1);
check("2 つとも打ち直せる", rows().slice(0, 4), ["7", "8", "END", ">"]);

// 線の模様、枠、塗り。点の並びは、実機の ROM で描いたもの
/** CLS の後に文を実行して、上の 4 行 × 24 ドットを読む。 @param {string} text */
function drawn(text) {
  program([`10 CLS:${text}`, "20 GOTO 20"]);
  type("RUN", 1);
  const dots = [0, 1, 2, 3].map(y => Array.from({ length: 24 }, (_, x) => ".#"[core.screen.point(x, y)]).join(""));
  core.key(Codes["ON/BRK"], true);
  sec(0.1);
  core.key(Codes["ON/BRK"], false);
  sec(0.3);
  return dots;
}
check("模様は下のバイトから使い、塗りの行をまたいで続く", drawn("LINE (0,0)-(20,3),&H8003,BF"), [
  "......###...............",
  ".###.............###....",
  "............###.........",
  ".......###..............",
]);
check("枠の角は、反転でも 1 回だけ描く", drawn("LINE (0,0)-(9,2),X,B:LINE (12,1)-(20,1),X,B"), [
  "##########..............",
  "#........#..#########...",
  "##########..............",
  "........................",
]);
check("画面の外の点でも、模様は進む", drawn("LINE (-6,2)-(30,2),&H8003")[2], "###.............###.....");
check("後ろに続きのある B は、模様の変数", drawn("B=0:LINE (0,0)-(9,2),B,B")[0], "........................");
direct("LINE (0,0)-(20,9),X,&H1234,B");
check("LINE は、書き方と模様の残りを置いていく", [core.r8(0xbfc96), core.r16(0xbfc2a)], [2, 0x48d0]);
const LineCall = [
  10, 255, 255, 170, 42, 252, 11, 48, 204, 212, 9, 48, 204, 213, 0, 48, 204, 216, 0, 48, 204, 217, 0, 48, 204, 214, 0,
  48, 204, 215, 0, 12, 0, 0, 0, 13, 0, 0, 0, 9, 78, 8, 0, 5, 232, 255, 15, 138, 42, 252, 11, 170, 0, 225, 11, 7,
]; // IOCS 4Eh で (0,0)-(9,0) を描く（A = 0）
LineCall.forEach((v, i) => core.w8(0xbe000 + i, v));
check(
  "機械語から呼ぶ線の書き方は、A ではなく BFC96h",
  drawn("LINE (0,0)-(20,0):POKE &HBFC96,1:CALL &HBE000")[0],
  "..........###########...",
);
check("CIRCLE は、エラーにならず何も描かない", drawn("CIRCLE (9,9),5:PSET (0,0)")[0], "#.......................");
check("PSET に S は付けられない", drawn("PSET (0,0),S").length && direct("PSET (0,0),S"), ["Syntax error"]);

// コードレビューで見つかったもの
check("とても小さい数で ROT しても止まらない", direct("PRINT 2 ROT 1E-71"), ["Overflow"]);
check("負のとても小さい数で ROT", trimmed(direct("PRINT -2 ROT -1E-80")), ["0"]);
type("POKE &HBFC9D,255");
machineCode(
  [...mv(0xd4, 45), ...mv(0xd5, 0), ...mv(0xd6, 0), ...mv(0xd7, 0), 0x08, 0x41, 0x09, 0x41].concat([
    0x05, 0xe8, 0xff, 0x0f, 0x07,
  ]),
); // IOCS 41h：窓の幅が 40 より大きくても、40 桁目から先には書かない
alive("窓の幅が画面より大きくても動く");
type("POKE &HBFC9D,40");
direct('KEY 3,"THREE"');
check("KEY の文字列に CHR$ 255 は入れられない", direct('KEY 1,"A"+CHR$ 255+"B"'), ["Illegal function call"]);
check("CHR$ 255 で、ほかの PF キーがずれない", core.basic.keyWords?.[2], "THREE");
run(['10 PRINT "A";USING INPUT$ 2;5'], 0.5);
core.keys.feed.push(35, 35);
sec(1);
check("PRINT USING の書式を INPUT$ で読む", trimmed(rows()).filter(Boolean), ["A 5", ">"]);
check(
  "DATA の行のエラーから RESUME NEXT で、READ の後ろへ戻る",
  trimmed(run(["10 ON ERROR GOTO 100", '20 READ A:PRINT "BACK"', "30 END", "50 DATA 1X", "100 PRINT ERL:RESUME NEXT"])),
  ["50", "BACK"],
);
program(["10 ON ERROR GOTO 100", "20 A=1/0", "30 END", "100 STOP"]);
type("RUN", 1);
input.tap(Codes.BASIC); // PRO モードで行を足す
sec(1);
type("5 REM", 0.5);
check("エラーの処理の途中で行を直したら、戻る所を消す", core.basic.resuming, null);
check("行を直したら、ON ERROR も消す", core.basic.handler, 0);
input.tap(Codes.BASIC);
sec(1);
program(["10 PRINT 1", "20 PRINT 2", "30 PRINT 3"]);
core.w8(core.basic.program.next(core.basic.program.first) + 2, 0); // 2 行目の長さを 0 にする（POKE で壊したもの）
input.tap(Codes.BASIC); // LIST は PRO モードで
sec(1);
type("LIST", 1);
check("長さ 0 の行で、プログラムは終わる", trimmed(rows()).filter(Boolean), ["10:PRINT 1"]);
input.tap(Codes.BASIC);
sec(1);
alive("長さ 0 の行があっても LIST できる");
const aer = core.blocks.list().find(b => b.name.startsWith("AER"));
if (aer) core.w24(aer.at + 0x16, 0); // 区画の、使っている大きさを 0 にする
core.write(0xb9100, new TextEncoder().encode("S1:AER        "));
machineCode([0x0c, 0x00, 0x91, 0x0b, 0x09, 1, 0x08, 1, 0x05, 0xe4, 0xff, 0x0f, 0x07]); // FCS 01h：開く
alive("区画の頭が壊れていても、FCS で開こうとしても動く");
core.reset(false);
sec(2);

// FCS で書いた後の待ちの途中で保存して戻しても、もう一度は書かない
core.write(0xb9100, new TextEncoder().encode("X:T       DAT"));
core.write(0xb9200, new TextEncoder().encode("ABCD"));
const fcs = il => [0x09, il, 0x05, 0xe4, 0xff, 0x0f];
const write4 = [0x0c, 0x00, 0x92, 0x0b, 0x0d, 4, 0, 0, ...fcs(4)];
core.write(
  0xb9000,
  Uint8Array.from([0x0c, 0x00, 0x91, 0x0b, ...fcs(0), ...write4, ...write4, ...write4, ...fcs(2), 0x07]),
);
input.paste("CALL &HB9000\n");
let swapped = false;
for (let i = 0; i < 200000 && !swapped; i++) {
  input.run(200);
  const top = core.frames.at(-1),
    file = core.files.open[0];
  if (top?.kind === "iocs" && file?.data.length === 4 && top.until > core.cycles) {
    const state = core.snapshot();
    core.dispose();
    core = makeCore();
    disk.mount(core);
    swapped = core.restore(state);
  }
}
sec(2);
check("書き終えた FCS を戻しても、書き直さない", [swapped, disk.read("T.DAT")?.bytes.length], [true, 12]);

// 2 回目のコードレビューで見つかったもの
/** X: のファイルの中身。 @param {string} name */
const text = name => new TextDecoder().decode(disk.read(name)?.bytes ?? new Uint8Array());
/** 状態を保存して、新しい本体に戻す。 @returns {boolean} 戻せたか */
function swapCore() {
  const state = core.snapshot();
  if (!state) return false;
  core.dispose();
  core = makeCore();
  disk.mount(core);
  return core.restore(state);
}
// 割り込みの処理の中（P が RETI のところ）で保存しても、FCS で書く続きは消えない
const write1k = [0x0c, 0x00, 0x93, 0x0b, 0x0d, 0, 4, 0, ...fcs(4)];
core.write(
  0xb9000,
  Uint8Array.from([0x0c, 0x00, 0x91, 0x0b, ...fcs(0), ...write1k, ...write1k, ...write1k, ...fcs(2), 0x07]),
);
input.paste("CALL &HB9000\n");
swapped = false;
for (let i = 0; i < 400000 && !swapped; i++) {
  input.run(97);
  if (core.frames.at(-1)?.kind === "iocs" && core.reg(9) === 0xf0022 && core.files.open[0]?.data.length > 0)
    swapped = swapCore();
}
sec(2);
check("割り込みの中で戻しても、FCS の続きを書く", [swapped, disk.read("T.DAT")?.bytes.length], [true, 3072]);
// 機械語から BASIC の文（SYSTM 43h）を実行している途中でも保存でき、戻すと、その文は BRK で止めたことになる
const fromMachine = [...mv(0xd6, 8), 0x0c, 0x00, 0x91, 0x0b, 0x08, 4, 0x09, 0x43, 0x05, 0xe8, 0xff, 0x0f, 0x07];
core.write(0xb9100, Uint8Array.from([...tokenize('PRINT #1,"AB"', false).body, 0x0d]));
core.write(0xb9000, Uint8Array.from(fromMachine));
program(['10 OPEN "X:S.DAT" FOR OUTPUT AS #1', "20 CALL &HB9000", '30 CLOSE #1:PRINT "DONE"']);
input.paste("RUN\n");
let midway = false;
for (let i = 0; i < 200000 && !midway; i++) {
  input.run(200);
  if (core.frames.at(-1)?.kind === "iocs" && core.frames.at(-1).work && core.files.open[0]?.data.length > 0)
    midway = swapCore();
}
sec(3);
check("機械語から実行している BASIC の文の途中でも、保存して戻せる", midway, true);
check("その文は 2 度実行しない", "AB\r\n".startsWith(text("S.DAT")) && rows().some(r => r.includes("DONE")), true);
core.write(0xb9100, Uint8Array.from([...tokenize("A$=INPUT$ 1", false).body, 0x0d]));
core.write(0xb9000, Uint8Array.from(fromMachine));
program(['10 A$="X"', "20 CALL &HB9000", '30 PRINT "DONE";A$']);
type("CLS");
type("RUN");
check("キーを待っている間も、保存して戻せる", [core.frames.at(-1)?.call?.outer != null, swapCore()], [true, true]);
sec(1);
check(
  "戻すと、その文を止めて、プログラムが続く",
  rows().some(r => r.includes("DONEX")),
  true,
);
// 電源を切ったまま保存して戻しても、ON で画面が点き、ふだんの ON と同じく RUN モードになって画面が消える
if (core.basic.mode !== 2) input.tap(Codes.BASIC); // PRO モードで切る
sec(0.5);
type("PRINT 12345", 1);
input.tap(Codes.OFF);
sec(1);
check("電源を切ったまま戻せる", swapCore(), true);
sec(0.5);
input.tap(Codes["ON/BRK"]);
sec(1.5);
check(
  "戻したあと、ON で画面が点く",
  core.pixels().some(v => v),
  true,
);
check("戻したあと、ON で RUN モードになり、画面が消える", [core.basic.mode, rows().join("").trim()], [1, ">"]);
alive("電源を入れ直したあとも動く");
// X: は、開いたままのファイルにも保護をかけられ、閉じるときに書く（純正と同じ）
type('OPEN "X:Q.DAT" FOR OUTPUT AS #1:PRINT #1,"HI"');
check('X: の開いたままのファイルに SET "P" ができる', direct('SET "X:Q.DAT","P"'), []);
type('PRINT #1,"YO":CLOSE #1');
check("保護をかけたあとも、閉じて書ける", text("Q.DAT"), "HI\r\nYO\r\n");
// IOCS で RAMFILE の後ろを広げても、E: の大きさは書ける所で数える
type('INIT "E:4K"', 2);
core.write(0xb9100, new TextEncoder().encode("RAMFILE    "));
machineCode(
  [...mv(0xd6, 6), 0x09, 0x47, 0x05, 0xe8, 0xff, 0x0f, ...mv(0xd6, 6), 0x0c, 0x00, 0x91, 0x0b].concat([
    0x0d, 0x00, 0x06, 0x00, 0x08, 0, 0x09, 0x42, 0x05, 0xe8, 0xff, 0x0f, 0x07,
  ]),
);
check("広げたあとの E: の大きさ", core.files.ram.kb, 4);
direct(
  'OPEN "E:BIG" FOR OUTPUT AS #1:FOR I=1 TO 60:PRINT #1,"0123456789012345678901234567890123456789012345678901234567890123456789":NEXT I:CLOSE #1',
  6,
);
alive("広げた RAMFILE に入りきらないファイルを書いても動く");
// E: の開いたままのファイルには、保護をかけられない（かけると、閉じるときに書けない）
type('OPEN "E:Q.DAT" FOR OUTPUT AS #1');
check('E: の開いたままのファイルに SET "P" はできない', direct('SET "E:Q.DAT","P"').length > 0, true);
type("CLOSE #1");
type('INIT "E:0K"', 2);
// RESET（RAM が無事なとき）は、変数と配列を残す
type('DEFDBL Q:DIM X(10):X(5)=7:AB=3:B$="HI"');
core.reset(false);
sec(2);
check("RESET のあとも変数が残る", trimmed(direct("PRINT AB;B$")), ["3 HI"]);
check("RESET のあとも配列が残る", trimmed(direct("PRINT X(5)")), ["7"]);
check("RESET で DEFDBL の指定は消える", trimmed(direct("Q=1/3:PRINT Q")), ["3.333333333E-01"]);
type("CLEAR");
// 純正と同じ値やエラー
check(
  "RND に負の数を渡すと、0〜1 の決まった値",
  run(["10 X=RND -1:Y=RND 0.5:PRINT X;Y"]),
  run(["10 X=RND -1:Y=RND 0.5:PRINT X;Y"]),
);
check("RND -1 は 1 ではない", direct("PRINT RND -1")[0].trim() !== "1", true);
const seeded = x => run([`10 X=RND ${x}:Y=RND 0.5:PRINT X;Y`]);
check("RND -1 と RND -0.1 は同じ並び", seeded(-0.1), seeded(-1));
check("RND -1 と RND -2 は違う並び", JSON.stringify(seeded(-2)) !== JSON.stringify(seeded(-1)), true);
check(
  "つないだ文字列は 254 文字まで",
  trimmed(run(["5 ON ERROR GOTO 100", '10 A$="":FOR I=1 TO 300:A$=A$+"X":NEXT', "100 PRINT I;LEN(A$)"])),
  ["255  254"],
);
check("NOT 32768 は範囲の外", direct("PRINT NOT 32768"), ["Data out of range"]);
check("65535 AND 1 は範囲の外", direct("PRINT 65535 AND 1"), ["Data out of range"]);
check("TAN 90 は Overflow", direct("DEGREE:PRINT TAN 90"), ["Overflow"]);
check("RADIAN の TAN(PI/2) は Overflow", direct("RADIAN:PRINT TAN(PI/2)"), ["Overflow"]);
check("RADIAN の COS(PI/2) と SIN PI は 0", trimmed(direct("PRINT COS(PI/2):PRINT SIN PI")), ["0", "0"]);
check("直角から 1E-10 ずれれば値になる", direct("PRINT TAN(PI/2+1E-10)")[0] !== "Overflow", true);
check("とても大きな角度は直角とみなさない", direct("PRINT TAN 100000141")[0] !== "Overflow", true);
check(
  "大きな角度の小さな値は 0 にしない",
  trimmed(direct("PRINT COS 117.8097245:PRINT SIN 10040.53012")).includes("0"),
  false,
);
type("DEGREE");
check("POL(0,0) はエラー", direct("PRINT POL(0,0)"), ["Illegal function call"]);
check("POL(1E-60,0) もエラー", direct("PRINT POL(1E-60,0)"), ["Illegal function call"]);
check("POL(1E-50,1E-50) もエラー", direct("PRINT POL(1E-50,1E-50)"), ["Illegal function call"]);
check("POINT の X は 32767 まで", direct("PRINT POINT(32768,0)"), ["Data out of range"]);
run(["10 INPUT A", '20 PRINT "V";A'], 0.5);
type("LEN INPUT$(1)", 0.5);
input.paste("Z");
sec(1);
check(
  "数の INPUT に INPUT$ と打つと、キーを待って計算する",
  rows().some(r => r.startsWith("V 1")),
  true,
);
// ON の飛び先が、純正の RUN が行の位置に書き換えた形（0〜3 で始まる 3 バイト）でも読み飛ばせる
program(["10 ON 2 GOTO 20,30", '20 PRINT "A":END', '30 PRINT "B":END']);
const first = core.basic.program.first,
  body = core.basic.program.body(first),
  at = first + 3 + body.findIndex((v, i) => v === 0x14 && body[i - 1] === 0) - 2, // 20 の行番号の印（ON 1 で飛んだもの）
  offset = core.basic.program.find(20) - core.i24(0xcb) - 1;
core.write(at, Uint8Array.from([offset >> 16, offset & 0xff, (offset >> 8) & 0xff]));
check("書き換えた形の ON の飛び先を読み飛ばす", trimmed(direct("GOTO 10")), ["B"]);

// 速いタイマーは SCR のビット 1（MTS）が 1 なら 1/64 秒、0 なら 4 ms（音楽を速いタイマーで鳴らすゲームが使う）
{
  const { m } = core.basic,
    [ImImr, ImIsr, ImScr] = [0xfb, 0xfc, 0xfd],
    saved = [ImImr, ImScr].map(a => m.i8(a)),
    fired = (scr, cycles) => {
      m.wi8(ImImr, 0); // 割り込みに取られないようにする
      m.wi8(ImScr, scr);
      m.wi8(ImIsr, 0);
      const before = core.cycles;
      while (core.cycles - before < cycles) core.run(64);
      return (m.i8(ImIsr) & 1) === 1;
    };
  check(
    "速いタイマー：SCR ビット 1 が 0 なら 4 ms で、1 なら 1/64 秒で立つ",
    [fired(0, CpuHz / 250 + 300), fired(2, CpuHz / 250 + 300), fired(2, CpuHz / 64 + 300)],
    [true, false, true],
  );
  m.wi8(ImImr, saved[0]);
  m.wi8(ImScr, saved[1]);
}

// 画面の SHIFT は、短く押しただけなら次のキーまで押したまま。長く押したか、押している間にほかのキーを
// 押したら、指を離すと離す（ゲームで SHIFT をボタンとして使うため）
{
  const sent = [],
    keys = new KeyInput(() => ({ key: (code, down) => sent.push([code, down]), release() {} })),
    shiftHeld = () => keys.held.has(Codes.SHIFT);
  keys.toggleModifier("SHIFT");
  keys.modifierUp("SHIFT", false);
  const short = shiftHeld();
  keys.clear();
  keys.toggleModifier("SHIFT");
  keys.modifierUp("SHIFT", true);
  const long = shiftHeld();
  keys.clear();
  keys.toggleModifier("SHIFT");
  keys.hold("p2", Codes.A);
  keys.unhold("p2");
  const during = shiftHeld();
  keys.modifierUp("SHIFT", false);
  check(
    "画面の SHIFT：短く押す／長く押す／押している間に A を押した、ときの指を離したあと",
    [short, long, during, shiftHeld(), keys.queue.at(-1)?.code === Codes.SHIFT && keys.queue.at(-1)?.down],
    [true, false, true, false, false],
  );
}

console.log(failed ? "FAILED" : "all passed");
process.exit(failed ? 1 : 0);
