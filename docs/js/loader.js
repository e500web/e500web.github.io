// SPDX-License-Identifier: GPL-2.0-or-later
// BAS・BIN を本体に読み込む手順。Windows 版の BinaryTransfer.cs・ProgramLoader.cs にあたる。
//
// 手順は { label, turbo, step(ctx) } の並びで、Runner が毎フレーム 1 つずつ進める。step() は「まだ終わっていない」なら
// false を返し、次のフレームでまた呼ばれる。こうして、本体を動かしながら、キー入力が終わるのや画面が変わるのを待つ。
//
// どのファイルも、初めの手順は同じ：動いているものを止める → BASIC の RUN にする → キーを受け付けるか確かめる。
// そのあとは plan() がファイルの形で分ける：
//   .e500                BASIC を RAM に直接入れ、機械語エリアを広げて機械語を書き、RUN か CALL を打つ（packageSteps）
//   SAVE M の BIN        機械語エリアを確保し、メモリに書き込んで CALL を打つ（binSteps）
//   本体が保存した BAS   RAM に直接入れて RUN を打つ（savedBasicSteps）
//   テキストの BAS       仮のファイルを X: に置き、本体に LOAD させて RUN を打つ（sourceSteps）
import {
  AreaTop,
  RamEnd,
  StatusOff,
  callAddresses,
  chain,
  freeBytes,
  inTextForm,
  isSavedBasic,
  largest,
  loadSavedBasic,
  machineCodeArea,
  passwordNote,
  programBlock,
  ramBottom,
  reserveCommand,
  savedBasic,
} from "./basicram.js";
import { decodeText, sourceLines } from "./basicsource.js";
import { HeaderLength, readHeader, withHeader } from "./bin.js";
import { CpuHz, RegP, hex5 } from "./core.js";
import { LentName } from "./disk.js";
import { Codes } from "./keyboard.js";
import { tr } from "./lang.js";
import { isPackage, parsePackage } from "./package.js";

// ---- 本体の状態 --------------------------------------------------------------------------------
/**
 * 今のモード：1 プログラム実行中、2 RUN、4 PRO（表示シンボル）。
 * @param {import("./core.js").Core} core 本体。
 * @returns {number} 表示シンボルのバイト 0 の下 3 ビット（BUSY・RUN・PRO）。
 */
export const modeOf = core => core.symbols(0) & 7;

const ModeRunning = 1,
  ModeRun = 2,
  ModePro = 4;

/** 表示シンボルのバイト 4 の「カナ」。 */
const KanaSymbol = 2;

// ---- ファイルの形ごとの手順 --------------------------------------------------------------------
/**
 * 読み込みの手順を作る。手順は {label, step(ctx)} の並びで、step が true を返したら次へ進む。
 * ctx = {core, input, disk, notify, fail}
 *
 * 動いているプログラムを止め、BASIC の RUN にしてから、ファイルの形に合わせて読み込む：SAVE M のヘッダーがあれば BIN、
 * 本体が保存した形なら BAS を RAM に直接、それ以外はテキストの BASIC として本体に LOAD させる。手順を進めるのは Runner。
 * 手順の turbo が true のあいだ、ui/mainloop.js は本体をできるだけ速く動かす。BIN を書いたら ctx.entry と ctx.lastCall に
 * CALL する番地を入れる。
 * @param {string} name ファイルの名前（.bin で終わるかを見る。知らせる文にも使う）。
 * @param {Uint8Array} bytes ファイルの中身。
 * @param {{run?: boolean, call?: number | null, reserve?: number | null}} [options] run：読み込んだあと実行するか
 *   （BAS は RUN、BIN は CALL）。call：BIN を CALL する番地（null なら自動）。reserve：先に機械語エリアをこの
 *   大きさ（バイト）にする（null ならしない）。
 * @returns {{label: string, turbo?: boolean, step: (ctx: object) => boolean}[]} 手順の並び。
 * @throws {Error} 名前が .bin なのにヘッダーがないとき、BASIC でもテキストでもないファイルのとき、
 *   テキストの BASIC に行番号の付いた行がないとき、.e500 の形でないとき。
 */
export function plan(name, bytes, { run = true, call = null, reserve = null } = {}) {
  const steps = [];
  const header = readHeader(bytes);
  steps.push(stopMachineCode(), waitIdle(), breakProgram(), toRun(), checkBasic());
  if (reserve !== null) steps.push(...reserveSteps(reserve), breakProgram(), toRun());
  if (isPackage(name, bytes)) steps.push(...packageSteps(name, bytes, run, call));
  else if (header) steps.push(...binSteps(name, bytes, header, run, call));
  else if (name.toLowerCase().endsWith(".bin"))
    throw new Error(
      tr(
        `${name} には SAVE M のヘッダーがないため、書き込む番地が分かりません。`,
        `${name} has no SAVE M header, so there is no telling where to load it.`,
      ),
    );
  else if (isSavedBasic(bytes)) steps.push(...savedBasicSteps(name, bytes, run));
  else steps.push(...sourceSteps(name, bytes, run));
  return steps;
}

/**
 * .e500（機械語エリアと BASIC のプログラム）を読み込む手順。Windows 版の ProgramLoader.LoadPackage と同じく聞かずに読み込む：
 * 機械語エリアが保存したときより小さければ広げ、BASIC は今のプログラムと置き換え（入っていなければそのまま）、
 * エリアを 0 にしてから機械語を書く。
 * run なら、BASIC があれば RUN、なければ BIN と同じく CALL を打つ。
 * @param {string} name ファイルの名前（知らせる文に使う）。
 * @param {Uint8Array} bytes ファイルの中身。
 * @param {boolean} run 読み込んだあと実行するか。
 * @param {number | null} call CALL する番地（null なら BIN と同じく決める）。
 * @returns {object[]} 手順の並び。
 * @throws {Error} .e500 の形でないとき。
 */
function packageSteps(name, bytes, run, call) {
  const p = parsePackage(bytes);
  const steps = [];
  const basic = p.basic.length > 0;
  // BASIC は確保のあとで入れる（先に入れると、確保して BASIC に戻るときに ARUN で、機械語を書く前に動き出す）。
  if (p.areaSize > 0)
    steps.push(
      ...reserveSteps(ctx => {
        const area = machineCodeArea(ctx.core);
        if (area?.size >= p.areaSize) return null;
        // あとで入れるプログラムが今のより長ければ、その分も空けておく。
        // RAM が読めないとき（free < 0）は、reserveSteps が「読めません」と断る。
        const longer = basic ? Math.max(0, p.basic.length - (savedBasic(ctx.core)?.length ?? 0)) : 0,
          free = freeBytes(ctx.core);
        if (area && free >= 0 && longer > 0) requireRoom(p.areaSize, largest(area.size, free - longer));
        return p.areaSize;
      }),
      breakProgram(), // 確保すると ROM が起動し直し、前のプログラムに ARUN があれば動き出す
      toRun(),
    );
  if (basic) steps.push(...savedBasicSteps(name, p.basic, false));
  // エリアを全部 0 にしてから機械語を書く（省いてある終わりの 00h で、前のプログラムが残したバイトを消す）。
  if (p.areaSize > 0)
    steps.push({
      label: "機械語エリアを 0 にする",
      step(ctx) {
        ctx.core.write(p.areaStart, new Uint8Array(p.areaSize));
        return true;
      },
    });
  if (p.code.length > 0) {
    const bin = withHeader(p.areaStart, p.code);
    steps.push(...binSteps(name, bin, readHeader(bin), run && !basic, call, !basic));
  }
  if (basic && run) steps.push(typeLine("RUN"));
  return steps;
}

/**
 * 本体が保存した形の BASIC を RAM に直接入れる手順。入れられなければ、手順の中で例外にする。
 * @param {string} name ファイルの名前（知らせる文に使う）。
 * @param {Uint8Array} bytes 保存した形の BASIC。
 * @param {boolean} run 入れたあと RUN を打つか。
 * @returns {object[]} 手順の並び。
 */
function savedBasicSteps(name, bytes, run) {
  const steps = [
    {
      label: "BAS を RAM に入れる",
      step(ctx) {
        ctx.disk.mount(ctx.core); // 止めたプログラムが開いていたファイルを閉じる（残ると RAM に入れられない）
        if (!loadSavedBasic(ctx.core, bytes))
          throw new Error(
            tr(`${name} を RAM に直接読み込めませんでした。`, `Could not load ${name} straight into RAM.`) +
              passwordNote(ctx.core),
          );
        ctx.notify(
          tr(
            `${name} を RAM に直接読み込みました（${bytes.length}バイト）。`,
            `Loaded ${name} straight into RAM (${bytes.length} bytes).`,
          ),
        );
        return true;
      },
    },
  ];
  if (run) steps.push(typeLine("RUN"));
  return steps;
}

/** 本体の LOAD が、次の行を読みに来なければエラーで止まったとみなす時間（サイクル）。 */
const LoadStalled = CpuHz * 10;
/** 読み終えたとみなすまで、ディスクが休んでいる時間（サイクル）。 */
const LoadSettled = CpuHz / 2;

/**
 * テキストでないファイル（画像、ZIP、壊れた BAS など）なら例外にする。
 * 読み込むと、いまのプログラムが消えて意味のない行に置き換わるため、手順を作る前に断る。
 * @param {string} name ファイルの名前。
 * @param {Uint8Array} bytes ファイルの中身。
 * @throws {Error} 本体が保存した形に見えるが正しくないとき、テキストにない制御文字があるとき、Web ページのとき。
 */
function requireText(name, bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0)
    throw new Error(
      tr(
        `${name} は本体が保存した形のファイルですが、壊れているか、パスワードが付いているため読み込めません。`,
        `${name} is in the form the machine saves, but it is damaged or has a password, so it cannot be loaded.`,
      ),
    );
  // テキストにある制御文字は、タブ・LF・VT・FF・CR と、終わりの印の 1Ah だけ。
  if (bytes.some(b => (b < 0x20 && !(b >= 9 && b <= 13) && b !== 0x1a) || b === 0x7f))
    throw new Error(tr(`${name} は BASIC のプログラムではありません。`, `${name} is not a BASIC program.`));
  if (/^\uFEFF?\s*</.test(decodeText(bytes.subarray(0, 1000))))
    throw new Error(
      tr(
        `${name} は BASIC のプログラムではなく、Web ページのようです。ファイルそのものの URL を使ってください。`,
        `${name} looks like a web page, not a BASIC program. Use the URL of the file itself.`,
      ),
    );
}

/**
 * テキストの BASIC のファイルを、LOAD できる行の並びにする。
 * @param {string} name ファイルの名前（例外の文に使う）。
 * @param {Uint8Array} bytes ファイルの中身。
 * @returns {{lines: {number: number, bytes: number[]}[], unsupported: string, unnumbered: number}} sourceLines() の戻り値。
 * @throws {Error} テキストでないとき、行番号の付いた行がないか、ない行のほうが多いとき。
 */
function readSource(name, bytes) {
  requireText(name, bytes);
  const source = sourceLines(decodeText(bytes)),
    { lines, unnumbered } = source;
  if (lines.length === 0)
    throw new Error(tr(`${name} には行番号の付いた行がありません。`, `${name} has no numbered lines.`));
  if (unnumbered > lines.length)
    throw new Error(
      tr(
        `${name} は BASIC のプログラムではないようです（行番号のない行が ${unnumbered} 行、ある行が ${lines.length} 行）。`,
        `${name} does not look like a BASIC program (${unnumbered} lines without a number, ${lines.length} with one).`,
      ),
    );
  return source;
}

/**
 * テキストの BASIC を、ポケットディスクに置いた一時ファイルから本体に LOAD させる手順。
 * 読み込んだあと、すべての行が RAM に入ったかを確かめる。
 * @param {string} name ファイルの名前（知らせる文に使う）。
 * @param {Uint8Array} bytes ソースのファイルの中身。
 * @param {boolean} run 読み込んだあと RUN を打つか。
 * @returns {object[]} 手順の並び。手順の中で、読み込めない行があれば例外にする。
 * @throws {Error} readSource() が断ったとき。
 */
function sourceSteps(name, bytes, run) {
  const source = readSource(name, bytes);
  const text = Uint8Array.from(source.lines.flatMap(line => [...line.bytes, 0x0d, 0x0a]));
  let tries = 0,
    before = 0, // LOAD を打つ前の disk.activity
    activity = null, // 最後に見た disk.activity（LOAD を打つ前は null）
    since = 0; // それに変わった時刻（打ち終わるまでは 0）
  const load = {
    label: "本体に LOAD させる",
    turbo: true,
    step(ctx) {
      const { core, disk, input } = ctx;
      if (activity === null) {
        disk.mount(core); // 止めたプログラムが開いていたファイルを閉じる
        disk.lend(text);
        before = activity = disk.activity;
        input.tap(Codes["C-CE"]);
        input.paste(`LOAD "X:${LentName}"\n`);
        since = 0;
        return false;
      }
      if (!input.idle) return false;
      // ディスクが動いている間は待つ。1 行ごとにディスクへ読みに来て、読み終えるとファイルを閉じる。
      // 途中の行がエラーになると、ファイルを開いたまま止まる。
      if (since === 0 || disk.activity !== activity) {
        activity = disk.activity;
        since = core.cycles;
        return false;
      }
      // LOAD を受け取ってから読み始めるまでも、前のプログラムが大きいと数秒かかる。
      // 読み終えてファイルを閉じたあとも、大きいプログラムでは RAM を詰め直すのに数秒かかり、その間は BUSY が点く。
      const finished = activity !== before && core.canSnapshot && !(modeOf(core) & ModeRunning);
      if (core.cycles - since < (finished ? LoadSettled : LoadStalled)) return false;
      if (activity === before || (finished && disk.failed)) {
        // 打った文字が届いていない（起動や前の読み込みの直後に、取りこぼすことがある）。ファイルの名前が
        // 欠けたときは、ディスクが「ファイルがない」エラーを返す。
        if (++tries >= 3)
          throw new Error(tr("本体が LOAD を受け付けません。", "The machine does not accept the LOAD command."));
        activity = null;
        return false;
      }
      if (finished && core.cycles - since < LoadStalled && programLines(core).size === 0) return false;
      disk.takeBack();
      const missing = missingLine(core, source.lines);
      if (missing) {
        disk.mount(core); // エラーで開いたままのファイルを閉じる
        throw new Error(
          tr(
            `${name} の ${missing.number} 行を、本体が読み込めませんでした（長すぎるか、空きが足りません）。`,
            `The machine could not load line ${missing.number} of ${name} (it is too long, or there is not enough free RAM).`,
          ),
        );
      }
      ctx.notify(loadedText(name, programLines(core).size, source));
      return true;
    },
  };
  return run ? [load, typeLine("RUN")] : [load];
}

/**
 * ソースの行のうち、RAM に入らなかった最初の行。RAM に余分な行があるときは、ソースの最初の行を返す。
 * @param {import("./core.js").Core} core 本体。
 * @param {{number: number}[]} lines ソースの行。
 * @returns {{number: number} | undefined} すべて入っていれば undefined。
 */
function missingLine(core, lines) {
  const loaded = programLines(core),
    wanted = new Set(lines.map(line => line.number));
  return lines.find(line => !loaded.has(line.number)) ?? (loaded.size === wanted.size ? undefined : lines[0]);
}

/**
 * テキストの BASIC を読み込めたときに知らせる文。
 * @param {string} name ファイルの名前。
 * @param {number} count RAM に入った行の数。
 * @param {{unsupported: string, unnumbered: number}} source readSource() の戻り値（省いたもの）。
 * @returns {string}
 */
function loadedText(name, count, { unsupported, unnumbered }) {
  let text = tr(`${name} を読み込みました（${count}行）。`, `Loaded ${name} (${count} lines).`);
  if (unnumbered)
    text += tr(` 行番号のない ${unnumbered} 行は省きました。`, ` Left out ${unnumbered} lines without a number.`);
  if (unsupported)
    text += tr(
      ` 本体にない文字 ${unsupported} は省きました。`,
      ` Left out characters the machine does not have: ${unsupported}`,
    );
  return text;
}

/**
 * RAM にある BASIC のプログラムの行番号。
 * @param {import("./core.js").Core} core 本体。
 * @returns {Set<number>}
 */
function programLines(core) {
  const file = savedBasic(core),
    numbers = new Set();
  if (file)
    for (let at = 0x13; at < file.length - 1; at += 3 + file[at + 2]) numbers.add((file[at] << 8) | file[at + 1]);
  return numbers;
}

// ---- 部品の手順 ------------------------------------------------------------------------------
/**
 * キー入力の待ち行列が空になるのを待つ手順。
 * @returns {object} 手順。
 */
function waitIdle() {
  return { label: "キー入力を待つ", step: ctx => ctx.input.idle };
}

/**
 * 1 行を打ち込む手順（C·CE で入力欄を消してから text と ENTER を打ち、打ち終わるまで待つ）。
 * @param {string | (() => string)} line 打つ行（本体のキーで打てる文字だけ）か、打つときに呼んでそれを作る関数。
 * @param {string} [label] 手順の名前。
 * @returns {object} 手順。
 */
function typeLine(line, label = String(line)) {
  let sent = false;
  return {
    label,
    turbo: true,
    step(ctx) {
      if (!sent) {
        ctx.input.tap(Codes["C-CE"]);
        ctx.input.paste((typeof line === "function" ? line() : line) + "\n");
        sent = true;
      }
      return ctx.input.idle;
    },
  };
}

/**
 * 機械語のプログラムが動いていたら、リセットして止める（RAM は残る）。機械語のゲームは RUN の表示を
 * 点けたまま動き、BREAK も効かないことが多いので、表示では分からない。CPU の PC を何度か見て、
 * ROM（C0000h〜）の外にあれば動いているとみなす。
 *
 * 12 回続けて ROM の中なら、何もせずに次へ進む。止めたときは 1.5 秒待ってから BASIC キーを押し、
 * さらに 0.25 秒待つ。
 * @returns {object} 手順。
 */
function stopMachineCode() {
  let seen = 0,
    until = null,
    pressed = false;
  return {
    label: "機械語のプログラムを止める",
    step(ctx) {
      if (until !== null) {
        if (ctx.core.cycles < until || !ctx.input.idle) return false;
        if (pressed) return true;
        // ROM はメインメニュー（BUSY が点く）に、内蔵の本体は BASIC に戻る。どちらも BASIC キーで入る。
        ctx.input.tap(Codes.BASIC);
        pressed = true;
        until = ctx.core.cycles + CpuHz / 4;
        return false;
      }
      if (ctx.core.reg(RegP) < RamEnd) {
        until = resetFirst(ctx);
        return false;
      }
      return ++seen >= 12;
    },
  };
}

/**
 * 止められないプログラムを、リセットして止める（RAM は残る）。
 * @param {object} ctx 手順の ctx。
 * @returns {number} 起動し終わるのを待つ時刻（本体のサイクル数）。
 */
function resetFirst(ctx) {
  ctx.input.clear();
  ctx.core.reset(false);
  ctx.notify(
    tr(
      "止まらないプログラムが動いていたので、先にリセットします（RAM は残ります）。",
      "A program that does not stop was running, so the machine is reset first (RAM is kept).",
    ),
  );
  return ctx.core.cycles + CpuHz * 1.5;
}

/**
 * 実行中の BASIC のプログラムを ON/BRK で止める手順。キーを待っている間は BUSY が消え、動いているかが
 * 表示では分からないので、いつも 1 回押す（電源が切れていれば入る。何も動いていなければ何も起きない）。
 * @returns {object} 手順。
 */
function breakProgram() {
  let until = 0;
  return {
    label: "BASIC のプログラムを止める",
    turbo: true,
    step(ctx) {
      if (!until) {
        ctx.input.tap(Codes["ON/BRK"]);
        until = ctx.core.cycles + CpuHz / 2;
        return false;
      }
      return ctx.input.idle && ctx.core.cycles >= until;
    },
  };
}

/**
 * BASIC の RUN にして、本体がキーを受け付けることを確かめる。カナの入力になっていれば、英字に戻す。
 *
 * キーを待っている間は BUSY が消えるので、表示だけでは、キーを待っているプログラムが動いているか分からない。
 * そこで BASIC キーを押して、RUN と PRO が入れ替わるかを見る。入れ替わらないときと、BREAK で止まらないときは
 * リセットする。
 * @returns {object} 手順。手順の中で、リセットしても止まらないとき・切り替えられないときは例外にする。
 */
function toRun() {
  let taps = 0,
    breaks = 0,
    resets = 0,
    settleUntil = 0,
    asked = null, // 最後に BASIC キーを押したときのモード（押していなければ null）
    answerUntil = 0,
    answered = false;
  const tap = (ctx, code, seconds = 0.25) => {
    ctx.input.tap(code);
    settleUntil = ctx.core.cycles + CpuHz * seconds;
    return false;
  };
  const askBasic = (ctx, mode) => {
    asked = mode;
    answerUntil = ctx.core.cycles + CpuHz * 4; // 大きいプログラムがあると、切り替わるまで 3 秒ほどかかる
    return tap(ctx, Codes.BASIC);
  };
  const reset = ctx => {
    if (resets++ >= 2)
      throw new Error(tr("動いているプログラムが止まりません。", "The running program does not stop."));
    settleUntil = resetFirst(ctx);
    asked = null;
    breaks = 0;
    return false;
  };
  return {
    label: "BASIC の RUN にする",
    turbo: true,
    step(ctx) {
      const { core, input } = ctx;
      if (!input.idle || core.cycles < settleUntil) return false;
      if (core.status & StatusOff) {
        // 電源を切った直後は、切り終わるまで ON が効かない。
        if (taps++ > 20) throw new Error(tr("電源が入りません。", "The power does not come on."));
        return tap(ctx, Codes["ON/BRK"], 0.5);
      }
      const mode = modeOf(core);
      if (asked !== null && mode !== asked && mode & (ModeRun | ModePro)) answered = true;
      if (mode & ModeRunning && mode & ModeRun) return breaks++ < 5 ? tap(ctx, Codes["ON/BRK"]) : reset(ctx);
      if (mode === ModeRun && answered) {
        // カナのままだと、命令がカナで入る。
        if (!(core.symbols(4) & KanaSymbol) || taps++ > 12) return true;
        return tap(ctx, Codes.KANA);
      }
      if (asked === mode && core.cycles < answerUntil && mode & (ModeRun | ModePro)) return false;
      if (asked === mode && mode & (ModeRun | ModePro)) return reset(ctx);
      if (taps++ > 12) throw new Error(tr("BASIC のモードに切り替えられません。", "Could not switch the BASIC mode."));
      // 正規 ROM は、RAM が空のまま起動すると PF1 を待つ画面になる（PF1 で RAM を初期化してメインメニューへ進む）。
      // BASIC キーで入れないときは PF1 も試す。初期化は RAM 256KB で 3.5 秒ほどかかるので、PF1 のあとは長く待つ。
      if (!(mode & (ModeRun | ModePro)) && taps % 3 === 0) return tap(ctx, Codes.F1, 5);
      return askBasic(ctx, mode);
    },
  };
}

/**
 * BASIC のプログラムを置き換えられることを確かめる手順。TEXT コマンドで文字の形になっていれば、BASIC コマンドで戻す
 * （そのままでは、読み込んだ行が中間コードにならない）。内蔵の GRAPH（PC-1490UII・PC-U6000）の途中で BASIC に
 * 移ると、ROM は GRAPH を BASIC のプログラムとして扱ったままになり、読み込めない。
 * @returns {object} 手順。手順の中で、読み込めないときは例外にする。
 */
function checkBasic() {
  let limit = 0,
    typed = false;
  return {
    label: "BASIC のプログラムを確かめる",
    turbo: true,
    step({ core, input }) {
      if (inTextForm(core) || (typed && modeOf(core) !== ModeRun)) {
        limit ||= core.cycles + CpuHz * 20;
        if (core.cycles > limit)
          throw new Error(
            tr(
              "プログラムが TEXT コマンドで文字の形になっています。本体で BASIC コマンドを使って戻してから読み込んでください。",
              "The program is in text form (the TEXT command). Turn it back with the BASIC command on the machine, then load again.",
            ),
          );
        if (!typed) {
          // BASIC コマンドは PRO で使う。前後の BASIC キーで、RUN と PRO を切り替える。
          input.tap(Codes.BASIC);
          input.tap(Codes["C-CE"]);
          input.paste("BASIC\n\n");
          input.tap(Codes.BASIC);
          typed = true;
        }
        return false;
      }
      if (!input.idle) return false;
      if (chain(core) && !programBlock(core) && !passwordNote(core))
        throw new Error(
          tr(
            "本体が GRAPH を使っている途中なので読み込めません。MENU から GRAPH を開き、その画面の [MENU]（PF5）を押してから BASIC に戻り、もう一度読み込んでください。",
            "Cannot load: the machine is in the middle of GRAPH. Open GRAPH from MENU, press [MENU] (PF5) on its screen, go back to BASIC and load again.",
          ),
        );
      return true;
    },
  };
}

// ---- 機械語エリアと BIN ------------------------------------------------------------------------
/**
 * 機械語エリアを確保するだけの手順（プログラムなしで URL に reserve= があるとき）。
 * 前回の続きに対して行うので、いまのエリアのほうが大きければ、中の機械語を壊さないようにそのままにする。
 * @param {number} size 機械語エリアの大きさ（バイト）。
 * @returns {object[]} 手順の並び（Runner.start に渡す）。
 */
export function planReserve(size) {
  const grown = ctx => (machineCodeArea(ctx.core)?.size >= size ? null : size);
  return [stopMachineCode(), waitIdle(), breakProgram(), toRun(), checkBasic(), ...reserveSteps(grown)];
}

/**
 * 機械語エリアを確保する命令を打ち込む（終わると、ROM はメインメニューか起動の画面に戻る）。
 * キー入力を待ち行列に入れるだけで、すぐに戻る。
 * @param {object} ctx 手順の ctx（ctx.input を使う）。
 * @param {number} size 機械語エリアの大きさ（バイト）。
 */
function typeReserve(ctx, size) {
  ctx.input.tap(Codes["C-CE"]);
  ctx.input.paste(reserveCommand(size) + "\n");
}

/**
 * 機械語エリアを確保する命令を打ったあと、BASIC の RUN に戻す係を作る。ROM はメインメニューか起動の画面に戻っているので、
 * BASIC キーを押して RUN になるのを待つ。
 * @returns {(ctx: object) => boolean} 毎回呼ぶ関数。RUN に戻ったら true。戻れなければ例外にする。
 */
function returnToRun() {
  let until = 0, // ROM が命令を受け取るのを待つ時刻
    taps = 0,
    shown = null, // いまのモードと、それに変わった時刻
    shownSince = 0,
    nextTap = 0, // 次に BASIC キー（か ON/BRK）を押してよい時刻
    busyUntil = 0; // BUSY が消えるのを待つ時刻
  return ({ core, input }) => {
    if (!input.idle) return false;
    until ||= core.cycles + CpuHz;
    if (core.cycles < until) return false;
    const mode = modeOf(core);
    // ROM は RAM を詰め直す間 BUSY を点ける。大きいプログラムがあると、BASIC に入るのにも 3 秒ほどかかる。
    if (mode === (ModeRun | ModeRunning)) {
      // それより長ければ、プログラムの ARUN で動き出したとみなして止める。
      busyUntil ||= core.cycles + CpuHz * 6;
      if (core.cycles < busyUntil || core.cycles < nextTap) return false;
      if (taps++ <= 8) {
        input.tap(Codes["ON/BRK"]);
        nextTap = core.cycles + CpuHz;
        return false;
      }
    }
    if (mode & ModeRun) return true;
    // 画面が変わる途中で押すと、2 回効いて PRO になることがある。落ち着いてから押し、RUN になるのを待つ。
    if (mode !== shown) {
      shown = mode;
      shownSince = core.cycles;
    }
    if (core.cycles < shownSince + CpuHz / 2 || core.cycles < nextTap) return false;
    if (taps++ > 8)
      throw new Error(
        tr(
          "機械語エリアを確保したあと、BASIC に戻れません。",
          "Could not return to BASIC after reserving the machine-code area.",
        ),
      );
    input.tap(Codes.BASIC);
    nextTap = core.cycles + CpuHz * 4;
    return false;
  };
}

/** 機械語エリアの大きさを、画面に出す 16 進の文字にする。 */
const hexText = size => size.toString(16).toUpperCase();

/**
 * 機械語エリアを size バイトにする手順（0 で返す）。BASIC のプログラムと変数は残る。
 * 打ち込んだ命令は、起動の直後などに取りこぼされることがあるので、BASIC の RUN に戻ったところで大きさを確かめ、
 * 違えば 3 回まで打ち直す。
 * @param {number | ((ctx: object) => number | null)} size 大きさ（バイト）か、最初に呼ばれたときにそれ（何もしないなら
 *   null）を返す関数。
 * @param {((size: number) => string) | null} [announce] 最初に打つときに知らせる文を作る関数（null なら決まった文）。
 * @returns {object[]} 手順の並び（1 つ）。手順の中で、エリアが読めない、大きすぎる、打ち直しても
 *   その大きさにならない、BASIC に戻れないときは例外にする。
 */
function reserveSteps(size, announce = null) {
  let want = null,
    tries = 0,
    returning = null; // 命令を打ったあとの、BASIC の RUN に戻す係
  return [
    {
      label: "機械語エリアを確保する",
      turbo: true,
      step(ctx) {
        const { core } = ctx;
        if (returning && !returning(ctx)) return false;
        if (want === null) {
          want = typeof size === "function" ? size(ctx) : size;
          if (want === null) return true;
        }
        const area = machineCodeArea(core),
          free = freeBytes(core);
        if (!area || free < 0)
          throw new Error(
            tr(
              "今の RAM からは機械語エリアを読めません。",
              "Could not read the machine-code area from the current RAM.",
            ),
          );
        if (area.size === want) return true;
        if (tries === 0) {
          requireRoom(want, largest(area.size, free));
          ctx.notify(announce?.(want) ?? reserveText(want));
        }
        if (tries++ >= 3)
          throw new Error(
            tr(
              `機械語エリアを ${hexText(want)}h バイトにできませんでした。`,
              `Could not set the machine-code area to ${hexText(want)}h bytes.`,
            ) + passwordNote(core),
          );
        typeReserve(ctx, want);
        returning = returnToRun();
        return false;
      },
    },
  ];
}

/**
 * 機械語エリアにしたい大きさが、この本体で取れる大きさを超えていたら例外にする。
 * @param {number} want したい大きさ（バイト）。
 * @param {number} most いちばん大きく取れる大きさ（バイト）。
 * @throws {Error} want が most を超えるとき。
 */
function requireRoom(want, most) {
  if (want > most)
    throw new Error(
      tr(
        `機械語エリアを ${hexText(want)}h バイトにはできません（この本体では、いちばん大きくて ${hexText(most)}h バイト）。`,
        `The machine-code area cannot be ${hexText(want)}h bytes (the most this machine can give is ${hexText(most)}h).`,
      ),
    );
}

/**
 * 機械語エリアの大きさを変えるときに知らせる文。
 * @param {number} want 変えたあとの大きさ（バイト）。
 * @returns {string}
 */
const reserveText = want =>
  want
    ? tr(
        `機械語エリアを ${hexText(want)}h バイト（${hex5(AreaTop - want)}〜BFBFF）にします。`,
        `Setting the machine-code area to ${hexText(want)}h bytes (${hex5(AreaTop - want)}-BFBFF).`,
      )
    : tr("機械語エリアを返します。", "Giving back the machine-code area.");

/**
 * CALL する番地：URL の指定、ヘッダーの実行アドレス、BASIC の CALL、BIN の先頭の順。
 * BASIC の CALL は、BIN の範囲に入る番地だけを使う（最初に出てくるもの）。
 * @param {import("./core.js").Core} core 本体。
 * @param {{start: number, length: number, exec: number | null}} header readHeader() の戻り値。
 * @param {number | null} call URL などで指定した番地（null なら指定なし）。
 * @returns {{address: number, source: string}} address：CALL する番地、source：どこから決めたか（知らせる文に使う）。
 */
function chooseEntry(core, header, call) {
  if (call !== null) return { address: call, source: tr("URL の指定", "given by the user") };
  if (header.exec !== null)
    return { address: header.exec, source: tr("ファイルに書かれた実行アドレス", "the run address in the file") };
  const end = header.start + header.length;
  const calls = callAddresses(core).filter(a => a >= header.start && a < end);
  return calls.length
    ? { address: calls[0], source: tr("BASIC のプログラムの CALL", "the CALL in the BASIC program") }
    : { address: header.start, source: tr("BIN の先頭", "the start of the BIN") };
}

/**
 * BIN を読み込む手順。RAM の範囲を確かめ、BIN が今の機械語エリアの下にはみ出すなら機械語エリアを広げてから書き込み、
 * run なら CALL を打つ。空きが足りなくて広げられないときは、知らせてそのまま書き込む。
 * @param {string} name ファイルの名前（知らせる文に使う）。
 * @param {Uint8Array} bytes ファイルの中身（ヘッダーを含む）。
 * @param {{start: number, length: number, exec: number | null}} header readHeader() の戻り値。
 * @param {boolean} run 書き込んだあと CALL するか。
 * @param {number | null} call CALL する番地（null なら chooseEntry で決める）。
 * @param {boolean} [hint=true] run でないとき、知らせる文に CALL する番地を書くか（BASIC から動かす .e500 では書かない）。
 * @returns {object[]} 手順の並び。手順の中で、内蔵 RAM にも RAM カードにも入らない範囲なら例外にする。
 */
function binSteps(name, bytes, header, run, call, hint = true) {
  const steps = [];
  const payload = bytes.subarray(HeaderLength);
  let entry = null,
    reserveSize = null;
  steps.push({
    label: "機械語エリアを確かめる",
    step(ctx) {
      const core = ctx.core,
        { start, length } = header,
        end = start + length;
      const inInternal = start >= ramBottom(core) && end <= RamEnd,
        inCard = core.cardKB > 0 && start >= 0x40000 && end <= 0x40000 + core.cardKB * 1024;
      if (!inInternal && !inCard)
        throw new Error(
          tr(
            `${name} は ${hex5(start)}〜${hex5(end - 1)} に入るファイルですが、この本体の RAM にはその範囲がありません。`,
            `${name} loads at ${hex5(start)}-${hex5(end - 1)}, but this machine has no RAM there.`,
          ),
        );
      entry = chooseEntry(core, header, call);
      const area = machineCodeArea(core);
      if (inInternal && end <= AreaTop && area && start < area.start) {
        const size = AreaTop - start,
          free = freeBytes(core);
        if (free >= 0 && size <= largest(area.size, free)) reserveSize = size;
        else
          ctx.notify(
            tr(
              `空きが足りないため機械語エリアを確保できません。${name} はそのまま書き込みます。`,
              `Not enough free RAM to reserve the machine-code area. Loading ${name} without it.`,
            ),
          );
      }
      return true;
    },
  });
  steps.push(
    ...reserveSteps(
      () => reserveSize,
      size =>
        tr(
          `機械語エリアを ${hexText(size)}h バイト確保してから、${name} を読み込みます。`,
          `Reserving ${hexText(size)}h bytes of machine-code area, then loading ${name}.`,
        ),
    ),
    breakProgram(), // 確保すると ROM が起動し直し、プログラムに ARUN があれば動き出す
    toRun(),
    {
      label: "BIN を書き込む",
      step(ctx) {
        ctx.core.write(header.start, payload);
        ctx.entry = ctx.lastCall = entry.address;
        const range = `${hex5(header.start)}-${hex5(header.start + header.length - 1)}`;
        let message = tr(
          `${name} を ${range} に書き込みました（${header.length}バイト）。`,
          `Loaded ${name} at ${range} (${header.length} bytes).`,
        );
        if (run)
          message += tr(
            ` CALL &H${hex5(entry.address)} で実行します（${entry.source}）。`,
            ` Running it with CALL &H${hex5(entry.address)} (${entry.source}).`,
          );
        else if (hint)
          message += tr(
            ` 実行は CALL &H${hex5(entry.address)}（${entry.source}）。`,
            ` To run it: CALL &H${hex5(entry.address)} (${entry.source}).`,
          );
        ctx.notify(message);
        return true;
      },
    },
  );
  if (run) steps.push(typeLine(() => `CALL &H${hex5(entry.address)}`, "CALL"));
  return steps;
}

// ---- もう一度実行する -------------------------------------------------------------------------
/**
 * RAM にあるプログラムをもう一度実行する手順。動いているものがあれば、止めてから始める。
 * @param {number | null} call 機械語なら CALL する番地、BASIC なら null（RUN を打つ）。
 * @returns {object[]} 手順の並び（Runner.start に渡す）。
 */
export function planRerun(call) {
  return [
    stopMachineCode(),
    waitIdle(),
    breakProgram(),
    toRun(),
    typeLine(call === null ? "RUN" : `CALL &H${hex5(call)}`),
  ];
}

// ---- 手順を進める ----------------------------------------------------------------------------
/** 手順を進める係。メインループから毎回 tick() を呼ぶ。 */
export class Runner {
  /**
   * 手順を進める係を作る（手順はまだない。start() で渡す）。
   * @param {{core: import("./core.js").Core | null, input: import("./keyboard.js").KeyInput,
   *   disk: import("./disk.js").Disk, notify: (message: string) => void, fail: (error: Error) => void}} ctx
   *   手順に渡すもの。core：本体、input：キー入力、disk：ポケットディスク、notify：知らせる文を出す、
   *   fail：手順が例外を投げたときに呼ぶ。手順が ctx.entry（いま読み込んだ BIN を CALL する番地）と
   *   ctx.lastCall（最後に読み込んだ BIN の番地。ほかのプログラムを読み込んでも残る）を書く。
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.steps = [];
  }
  /**
   * まだ手順が残っているか。
   * @returns {boolean}
   */
  get busy() {
    return this.steps.length > 0;
  }
  /**
   * いまの手順が、本体をできるだけ速く動かしてよいものか（手順の turbo）。
   * @returns {boolean}
   */
  get turbo() {
    return this.steps.length > 0 && !!this.steps[0].turbo;
  }
  /**
   * 手順を始める（残っていた手順は捨てる）。ctx.entry を null にする。
   * @param {object[]} steps plan()・planReserve() などで作った手順の並び（写して使う）。
   */
  start(steps) {
    this.steps = [...steps];
    this.ctx.entry = null;
  }
  /** 残りの手順を捨てる（fail は呼ばない）。 */
  cancel() {
    this.steps = [];
    this.ctx.disk?.takeBack();
  }
  /**
   * 手順を進める。終わった手順は続けて次を試し、1 回の呼び出しで多くて 8 つ進める。
   * 手順が例外を投げたら、残りを捨てて ctx.fail(例外) を呼ぶ（tick 自身は投げない）。
   */
  tick() {
    let guard = 0;
    while (this.steps.length && guard++ < 8) {
      try {
        if (!this.steps[0].step(this.ctx)) return;
      } catch (e) {
        this.cancel();
        this.ctx.fail(e);
        return;
      }
      this.steps.shift();
    }
  }
}
