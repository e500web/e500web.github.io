// SPDX-License-Identifier: GPL-2.0-or-later
// 本体の RAM の中の BASIC：プログラムの区画を見つけ、取り出し、直接入れる。機械語エリアの大きさも読む。
// Windows 版の BasicImage.cs・MachineCodeArea.cs にあたる。
//
// RAM は、内蔵 RAM の下端 +18h から名前付きの区画（DATA・TEXT など）が並び、その上に機械語エリアがある。
// 区画の頭（22h バイト）の、ここで使うところ：
//   +00h FBh、+01h 名前（8.3 の 11 文字と空白）、+11h 区画の大きさ（3 バイト）、+16h 使っている大きさ（3 バイト）、
//   +19h 区画の大きさ（もう一度）。+22h からが、SAVE で保存したファイルと同じ中身。
import { restoreTargets } from "./basictext.js";
import { le3, put3 } from "./bin.js";
import { tr } from "./lang.js";

/** 内蔵 RAM の終わり（ここから上は ROM）。 */
export const RamEnd = 0xc0000;

/**
 * 内蔵 RAM の下端。
 * @param {import("./core.js").Core} core 本体。
 * @returns {number} 内蔵 RAM の最初の番地（C0000h − 容量）。
 */
export const ramBottom = core => RamEnd - core.internalKB * 1024;
/** Core.status のビットのうち、電源が切れている。 */
export const StatusOff = 1;

// ---- 区画と、本体が保存した形の BASIC（中間コード） ------------------------------------------
const BlockHeader = 0x22, // 区画の頭の長さ（ここから保存したファイルの形）
  FormAt = BlockHeader + 2, // 区画の先頭から、プログラムの形まで
  TextForm = 8, // そのビット：TEXT コマンドで文字の形になっている
  PasswordAt = BlockHeader + 10, // 区画の先頭から、パスワードの 8 バイトまで（なければすべて 0）
  ProgramAt = 0x34, // 区画の先頭から、プログラムの行（の前の 0D）まで。保存した形の +4 にもこの値が入る
  ChainStart = 0x18, // 内蔵 RAM の下端から、最初の区画まで
  Margin = 0x100; // プログラムを直接入れたあと、前の区画に少なくとも残す空き（バイト）

/** プログラムの区画の名前（8.3 の "TEXT    BAS "）。 */
const TextName = [..."TEXT    BAS "].map(c => c.charCodeAt(0));
/** 内部 RAM の、プログラムの区画の番地（CBh〜CDh の 3 バイト）。 */
const ProgramPointer = 0xcb;
/** 中間コードの「CALL &H」（CALL の FE 31 と、文字の & H）。 */
const CallHexCode = [0xfe, 0x31, 0x26, 0x48];

/**
 * SAVE で保存した形（FF 00 00 00、プログラムの始め 34h と終わり、パスワード 8 バイト、0D、行、FF）か。
 * 行の並び（行番号が増えていくこと、長さと 0D の位置）まで確かめる。
 * @param {Uint8Array} file ファイルの中身。
 * @returns {boolean} 本体が保存した形の BASIC なら true。
 */
export function isSavedBasic(file) {
  if (file.length < 0x14 || file[0] !== 0xff || file[1] !== 0 || file[2] !== 0 || file[3] !== 0) return false;
  if (le3(file, 4) !== ProgramAt || le3(file, 7) !== BlockHeader + file.length - 1) return false;
  for (let i = 10; i < 18; i++) if (file[i] !== 0) return false;
  if (file[0x12] !== 0x0d || file[file.length - 1] !== 0xff) return false;
  // 行は「行番号 2 バイト（上の桁から）・長さ（0D まで）・中身・0D」。行番号は増えていく。
  const end = file.length - 1;
  let at = 0x13,
    last = 0;
  while (at < end) {
    if (at + 3 > end) return false;
    const number = (file[at] << 8) | file[at + 1],
      length = file[at + 2];
    if (number <= last || number > 65279) return false;
    if (length < 1 || at + 3 + length > end || file[at + 2 + length] !== 0x0d) return false;
    last = number;
    at += 3 + length;
  }
  return at === end;
}

/**
 * 内蔵 RAM の区画の並び（{at, size, used, text}）。読めなければ null。
 * 先頭が FBh でない区画まで（多くて 64 個）たどる。
 * @param {import("./core.js").Core} core 本体。
 * @returns {{at: number, size: number, used: number, text: boolean}[] | null} at：区画の番地、size：区画の大きさ、
 *   used：使っている大きさ、text：TEXT の区画か。区画の頭がおかしい、区画が 1 つもないときは null。
 */
export function chain(core) {
  let at = ramBottom(core) + ChainStart;
  const blocks = [];
  while (at < RamEnd - BlockHeader && blocks.length < 64) {
    const head = core.dump(at, 0x1c);
    if (head[0] !== 0xfb) break;
    const size = le3(head, 0x11),
      used = le3(head, 0x16);
    if (size < used || used < 0x1c || le3(head, 0x19) !== size || at + size > RamEnd) return null;
    blocks.push({ at, size, used, text: TextName.every((c, i) => head[1 + i] === c) });
    at += size;
  }
  return blocks.length ? blocks : null;
}

/**
 * ROM がプログラムの区画としている TEXT の区画。なければ undefined。
 * 内部 RAM の CBh〜CDh が指す区画で、名前が TEXT のもの。正規 ROM は、電源を切るときに区画を並べ直し、リセットの
 * あとは BASIC に入るまで CBh〜CDh を 0 にしておく。そのときは、1 つしかない TEXT の区画とする。
 * @param {import("./core.js").Core} core 本体。
 * @returns {{at: number, size: number, used: number, text: boolean} | undefined}
 */
export function programBlock(core) {
  const at = le3(core.imem(), ProgramPointer);
  const blocks = chain(core)?.filter(b => b.text) ?? [];
  const pointed = blocks.find(b => b.at === at);
  return pointed ?? ((at === 0 || core.status & StatusOff) && blocks.length === 1 ? blocks[0] : undefined);
}

/**
 * RAM のプログラムが、TEXT コマンドで文字の形になっているか（BASIC コマンドで戻すまで、行は中間コードにならない）。
 * @param {import("./core.js").Core} core 本体。
 * @returns {boolean}
 */
export function inTextForm(core) {
  const text = programBlock(core);
  return !!text && (core.dump(text.at + FormAt, 1)[0] & TextForm) !== 0;
}

/**
 * BASIC の空き（バイト）。区画が読めなければ -1。
 * @param {import("./core.js").Core} core 本体。
 * @returns {number} すべての区画の、大きさと使っている大きさの差の合計。区画が読めなければ -1。
 */
export function freeBytes(core) {
  const blocks = chain(core);
  return blocks ? blocks.reduce((sum, b) => sum + b.size - b.used, 0) : -1;
}

/**
 * RAM の BASIC プログラムにある CALL &H... の番地。
 * @param {import("./core.js").Core} core 本体。
 * @returns {number[]} 出てくる順の番地（同じものは 1 つ、FFFFFh まで）。プログラムがなければ空。
 */
export function callAddresses(core) {
  const found = [];
  const text = programBlock(core);
  if (!text || text.used <= ProgramAt) return found;
  const program = core.dump(text.at + ProgramAt, text.used - ProgramAt);
  for (let i = 0; i + 4 < program.length; i++) {
    if (CallHexCode.some((code, k) => program[i + k] !== code)) continue;
    // 続く 16 進の数字（6 桁まで）が番地。
    let address = 0,
      digits = 0;
    for (let j = i + 4; j < program.length && digits < 6; j++, digits++) {
      const ch = String.fromCharCode(program[j]);
      if (!/[0-9A-Fa-f]/.test(ch)) break;
      address = (address << 4) | parseInt(ch, 16);
    }
    if (digits > 0 && address <= 0xfffff && !found.includes(address)) found.push(address);
  }
  return found;
}

/**
 * RAM にある BASIC のプログラムを、本体が保存した形で取り出す。プログラムがなければ null。
 * 実行して書き換わった飛び先は、打ち込んだときの形に戻す。
 * @param {import("./core.js").Core} core 本体。
 * @returns {Uint8Array | null} SAVE で保存したのと同じ形のバイト列。プログラムがない、または形が合わなければ null。
 */
export function savedBasic(core) {
  const text = programBlock(core);
  if (!text || text.used <= BlockHeader + 0x14) return null;
  const file = core.dump(text.at + BlockHeader, text.used - BlockHeader);
  return isSavedBasic(file) ? restoreTargets(file) : null;
}

/**
 * savedBasic() が null を返した理由：プログラムはあるが、いまの形では取り出せないとき。
 * @param {import("./core.js").Core} core 本体。
 * @returns {string} 短い説明。プログラムがなければ ""。
 */
export function unreadableProgram(core) {
  if (passwordNote(core)) return tr("パスワードが付いています", "it has a password");
  if (inTextForm(core)) return tr("TEXT コマンドで文字の形になっています", "it is in text form, by the TEXT command");
  return "";
}

/**
 * RAM にある BASIC のプログラムにパスワードが付いていれば、その説明を返す（例外の文の後ろに付ける）。
 * 付いていると、ROM は機械語エリアの変更を断り、直接入れることもできない。区画の名前に続く属性も変わるので、
 * programBlock() では見つからない。
 * @param {import("./core.js").Core} core 本体。
 * @returns {string} 説明。付いていなければ ""。
 */
export function passwordNote(core) {
  const at = le3(core.imem(), ProgramPointer);
  if (!chain(core)?.some(b => b.at === at) || core.dump(at + PasswordAt, 8).every(b => b === 0)) return "";
  return tr(
    "RAM にある BASIC のプログラムにパスワードが付いています。本体の PASS で外してから読み込んでください。",
    " The BASIC program in RAM has a password. Take it off with PASS on the machine, then load again.",
  );
}

/**
 * 本体が保存した形の BASIC を RAM に直接入れる（LOAD と同じ置き方）。できなければ false、入らなければ例外。
 * TEXT の区画をプログラムの大きさにして次の区画の前に詰め、内部 RAM の CBh〜CDh を新しい番地にする。
 * false のとき（形が違う、状態を保存できない状態、区画が読めない、TEXT の区画が 1 つでないか先頭にある、
 * CBh〜CDh が TEXT の区画を指していない、TEXT と前の区画のどちらにも空きがない）は RAM を変えない。
 * @param {import("./core.js").Core} core 本体。
 * @param {Uint8Array} file 保存した形の BASIC（isSavedBasic が true のもの）。
 * @returns {boolean} 入れたら true。
 * @throws {Error} 空きが足りず、プログラムが入りきらないとき。
 */
export function loadSavedBasic(core, file) {
  if (!isSavedBasic(file) || !core.canSnapshot) return false;
  const blocks = chain(core);
  if (!blocks) return false;
  const textIndex = blocks.findIndex(b => b.text);
  if (textIndex < 1 || blocks.filter(b => b.text).length !== 1) return false;
  if (le3(core.imem(), ProgramPointer) !== blocks[textIndex].at) return false;
  const text = blocks[textIndex],
    before = blocks[textIndex - 1];
  // プログラムを次の区画の前に詰めて置き、前の区画に残りを持たせる。
  const size = BlockHeader + file.length;
  const top = text.at + text.size,
    at = top - size;
  const open = text.size > text.used,
    beforeFree = before.size > before.used;
  if (!open && !beforeFree) return false;
  const room = at - (before.at + before.used);
  if (room < Margin)
    throw new Error(
      tr(
        `プログラムが入りきりません（${size}バイト必要で、空きは${Math.max(0, room)}バイト）。`,
        `The program does not fit: it needs ${size} bytes and ${Math.max(0, room)} are free.`,
      ),
    );
  const block = new Uint8Array(size);
  block.set(core.dump(text.at, BlockHeader), 0);
  put3(block, 0x11, size);
  put3(block, 0x16, size);
  put3(block, 0x19, size);
  block.set(file, BlockHeader);
  const head = core.dump(before.at, 0x1c);
  put3(head, 0x11, at - before.at);
  put3(head, 0x19, at - before.at);
  if (at !== text.at) core.writeImem(ProgramPointer, [at & 255, (at >> 8) & 255, (at >> 16) & 255]);
  core.write(at, block);
  core.write(before.at, head);
  return true;
}

// ---- 機械語エリア ----------------------------------------------------------------------------
// BFD1Ah に入っている番地から BFBFFh まで。大きさは、ROM の IOCS（装置 8、命令 42h、公開入口 FFFD8h）で決める。
const AreaPointer = 0xbfd1a;
/** 機械語エリアの終わり（最後の番地の次）。 */
export const AreaTop = 0xbfc00;

/** 公開入口 FFFD8h が読む引数の置き場（ポインタの番地 3 バイトと、大きさ 3 バイト）。 */
const ReserveArgs = 0xbfe03,
  ReserveEntry = 0xfffd8;

/**
 * いまの機械語エリア（BFD1Ah の番地から BFBFFh まで）。
 * @param {import("./core.js").Core} core 本体。
 * @returns {{start: number, size: number} | null} start：最初の番地、size：大きさ（バイト、0 ならエリアなし）。
 *   BFD1Ah の番地が内蔵 RAM の下端から BFC00h までに入らなければ null。
 */
export function machineCodeArea(core) {
  const b = core.dump(AreaPointer, 3),
    start = le3(b, 0);
  if (start < ramBottom(core) || start > AreaTop) return null;
  return { start, size: AreaTop - start };
}

/**
 * 機械語エリアにできる、いちばん大きい大きさ。
 * @param {number} current いまの機械語エリアの大きさ（バイト）。
 * @param {number} free BASIC の空き（バイト、freeBytes() の値）。
 * @returns {number} current＋free から 200h を残して 100h 単位に切り捨てた大きさ（current より小さくはしない）。
 */
export const largest = (current, free) => Math.max(current, Math.floor((current + free - 0x200) / 0x100) * 0x100);

/**
 * 機械語エリアを size バイトにする BASIC の命令（数は 10 進。どの文字も本体のキーで打てる）。
 * @param {number} size 機械語エリアの大きさ（バイト、0 で返す）。
 * @returns {string} "POKE 785923,26,253,11,…:CALL 1048536" の形の命令。
 */
export const reserveCommand = size => {
  const args = [
    AreaPointer & 0xff,
    (AreaPointer >> 8) & 0xff,
    AreaPointer >> 16,
    size & 0xff,
    (size >> 8) & 0xff,
    size >> 16,
  ];
  return `POKE ${ReserveArgs},${args.join(",")}:CALL ${ReserveEntry}`;
};
