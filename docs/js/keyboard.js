// SPDX-License-Identifier: GPL-2.0-or-later
// 本体のキーボードの配線と、キー入力の待ち行列。Windows 版の Keyboard.cs と KeyInput.cs にあたる。
import { CpuHz, RegP } from "./core.js";

/** キーの行列（12行×8ビット）。PockEmul e500.cpp の配線。 */
export const Matrix = [
  ["TEXT", "Q", "MENU", "A", "BASIC", "Z", "SHIFT", "CTRL"],
  ["W", "E", "S", "D", "X", "C", "CAPS", "KANA"],
  ["R", "T", "F", "G", "V", "B", "SPACE", "DOWN"],
  ["Y", "U", "H", "J", "N", "M", "UP", "LEFT"],
  ["I", "O", "K", "L", ",", ";", "RIGHT", "ENTER"],
  ["RCL", "HYP", "HEX", "EXP", "7", "4", "1", "0"],
  ["STO", "SIN", "DEG", "^", "8", "5", "2", "+/-"],
  ["C-CE", "COS", "LN", "SQRT", "9", "6", "3", "."],
  ["STAT", "TAN", "LOG", "x²", "/", "*", "-", "+"],
  [")", "FSE", "1/x", "(", "DEL", "BS", "INS", "="],
  ["P", "2ndF", "F5", "F4", "F3", "F2", "F1", ""],
  ["OFF", "ON/BRK", "", "", "", "", "", ""],
];
/** キーの名前 → キーコード（行×8＋ビット）。 */
export const Codes = {};
Matrix.forEach((row, r) =>
  row.forEach((name, b) => {
    if (name) Codes[name] = r * 8 + b;
  }),
);

/**
 * キーコード → キーの名前。
 * @param {number} code キーコード（行×8＋ビット）。
 * @returns {string} Matrix の名前（空きの位置なら ""）。
 */
export const NameOf = code => Matrix[code >> 3][code & 7];

/** SHIFT を押して入力する文字と、その元のキー（ROM 7.3 の BFC33h の表）。 */
export const Shifted = {
  "!": "Q",
  '"': "W",
  "#": "E",
  $: "R",
  "%": "T",
  "&": "Y",
  "'": "U",
  "<": "I",
  ">": "O",
  "@": "P",
  "[": "A",
  "]": "S",
  "{": "D",
  "}": "F",
  "\\": "G",
  "|": "H",
  "~": "J",
  _: "K",
  "`": "M",
  "?": ",",
  ":": ";",
  "¥": "G",
  "¦": "H",
};

// ROM は速いタイマー（1/64 秒ごと）でキーを読み、押す・離すが別の走査に入ったものだけを数える。
// 押す 18000、離す 24000 サイクルは、取りこぼさない最短の組（Windows 版と同じ）。
// どれも、その操作を本体へ送ってから次の操作を送るまでに待つサイクル数。
export const KeyDownCycles = 18000, // キーを押したあと
  KeyUpCycles = 24000, // キーを離したあと
  ModeSettleCycles = 200000, // モードが変わるキー（BASIC・MENU・PF1）を離したあと、さらに待つ分
  ModifierCycles = 7500, // 画面で押したままにした SHIFT・CTRL を離したあと
  ShiftLeadCycles = 18000, // 一緒に押す SHIFT・CTRL を押したあと（そのキーを押す前）
  ShiftTailCycles = 18000; // 一緒に押した SHIFT・CTRL を離したあと

// 貼り付けで次の行を打つ前に、ROM が前の行を処理し終えるのを待つ（その間のキーは取りこぼされる。プログラムが大きいと
// 1 行に何秒もかかる）。初めの行を打っている間に実行した番地を覚えておき、しばらくそこだけを実行していれば、
// 次のキーを待っているとみなす。
/** 実行中の番地を見る間隔（サイクル）。 */
const SampleCycles = 100;
/** 覚えた番地だけをこれだけ実行したら、処理が終わったとみなす（サイクル）。 */
const QuietCycles = 120000;
/** 番地を覚える長さ（サイクル。行の途中なら、その行の終わりまで）。 */
const LearnCycles = 1200000;
/** 処理が終わらなくても（RUN を打ったときなど）、次の行を打つまでの時間（サイクル）。 */
const LineLimitCycles = 10 * CpuHz;

/**
 * 上の時間の最後のこれだけの間に実行した番地も覚える（サイクル）。初めの行を打つ間に通らなかった番地があると、
 * 待っていると見分けられず、行ごとに上の時間まで待つことになるため。
 */
const RelearnCycles = CpuHz;
/** 貼り付けで同じキーを続けて打つとき、離したあとにさらに待つ分（サイクル）。古い ROM はまれに 1 回と数える。 */
const RepeatCycles = 24000;

/**
 * 1文字に当たる本体のキーと、一緒に押す SHIFT（なければ -1）。なければ null。
 * 英字は大文字・小文字とも同じキー（SHIFT なし）。どちらが入るかは本体の CAPS の状態で決まる。
 * @param {string} ch 1文字。空白は SPACE のキーになる。
 * @returns {{code: number, modifier: number} | null} code：キーコード、modifier：一緒に押すキーのキーコード
 *   （SHIFT か -1）。本体のキーで打てない文字なら null。
 */
export function characterKey(ch) {
  const name = ch === " " ? "SPACE" : ch.toUpperCase();
  if ((name in Codes && name.length === 1) || name === "SPACE") return { code: Codes[name], modifier: -1 };
  if (ch in Shifted) return { code: Codes[Shifted[ch]], modifier: Codes.SHIFT };
  return null;
}

/**
 * キー入力の待ち行列：押す・離すを順に本体へ送り、ROM が読み取れる長さだけ保つ。
 * 押したままにしているキー（PC のキー、画面のキーを指で押している間）は離されるまで押したまま。
 */
export class KeyInput {
  /**
   * 空の待ち行列を作る。
   * @param {() => (import("./core.js").Core | null)} getCore いまの本体を返す関数（本体がなければ null。
   *   そのあいだキーは受け付けない）。
   * @param {(name: string, down: boolean) => void} [show] 本体のキーを押した・離したときに呼ぶ関数
   *   （name は Matrix のキーの名前。画面で押したキーを描くのに使う）。
   */
  constructor(getCore, show = () => {}) {
    this.getCore = getCore;
    this.show = show;
    /** @type {({code: number, down: boolean, cycles: number} | {newLine: true, cycles: 0})[]} newLine：前の行の処理を待つ */
    this.queue = [];
    this.held = new Set(); // 画面で押した SHIFT・CTRL（次のキーまで押したまま）
    // 画面の SHIFT・CTRL を押している指は、ゲームの操作なら（押したときにほかのキーを押したまま、押している間に
    // ほかのキーを送った、長く押した）離すと上がる。短く押しただけなら、文字を打つために次のキーまで押したまま。
    this.pressing = -1; // 指やボタンで今押している画面の SHIFT・CTRL（なければ -1）
    this.pressingWithKey = false; // pressing を押したときにほかのキーを押したままだったか、押している間にほかのキーを送ったか
    this.holding = new Map(); // 元 → {code, modifier}
    this.wait = 0;
    this.overrun = 0;
    /**
     * 貼り付けた文字を打っている間だけある。places：初めの行を打っている間に実行した番地、seen：見たサイクル数、
     * learnt：覚え終わったか。
     * @type {{places: Set<number>, seen: number, learnt: boolean} | null}
     */
    this.pasting = null;
    /**
     * 前の行の処理が終わるのを待っている間だけある。quiet：覚えた番地だけを実行したサイクル数、last：前に見た番地、
     * left：待つ残り。
     * @type {{quiet: number, last: number, left: number} | null}
     */
    this.settling = null;
  }
  /**
   * 待ち行列が空で、前の操作の待ち時間も過ぎたか（キー入力が終わったか）。
   * @returns {boolean}
   */
  get idle() {
    return this.queue.length === 0 && this.wait === 0 && !this.settling;
  }
  /**
   * モードが変わるキー（BASIC・MENU・PF1）か。このキーのあとは ModeSettleCycles だけ長く待つ。
   * @param {number} code キーコード。
   * @returns {boolean}
   */
  static changesMode(code) {
    return code === Codes.BASIC || code === Codes.MENU || code === Codes.F1;
  }
  /**
   * 操作を1つ待ち行列の後ろに足す（まだ送らない。送るのは next() と run()）。
   * @param {number} code キーコード。
   * @param {boolean} down true で押す、false で離す。
   * @param {number} cycles この操作を送ってから、次の操作を送るまでに待つサイクル数。
   */
  enqueue(code, down, cycles) {
    this.queue.push({ code, down, cycles });
  }
  /**
   * キーを1回押して離す。モードが変わるキーならそのあと長く待つ。画面で押したままにした SHIFT・CTRL は
   * そのあとで離す。本体がなければ何もしない。
   * @param {number} code キーコード。
   */
  tap(code) {
    if (!this.getCore()) return;
    this.enqueue(code, true, KeyDownCycles);
    this.enqueue(code, false, KeyUpCycles);
    if (KeyInput.changesMode(code)) this.enqueue(code, false, ModeSettleCycles);
    this.releaseHeld();
    this.next();
  }
  /**
   * 画面で押したままにした SHIFT・CTRL を離す（ほかのキーを押し終えたあと）。指で押している最中のものは残す。
   * 離す操作を待ち行列に足し、show で離したことを知らせる。
   */
  releaseHeld() {
    for (const modifier of [...this.held]) {
      if (modifier === this.pressing) {
        this.pressingWithKey = true;
        continue;
      }
      this.enqueue(modifier, false, ModifierCycles);
      this.held.delete(modifier);
      this.show(NameOf(modifier), false);
    }
  }
  /**
   * modifier を押したまま code を1回押して離し、そのあと modifier を離す。
   * @param {number} modifier 一緒に押すキー（SHIFT・CTRL）のキーコード。
   * @param {number} code キーコード。
   */
  tapWith(modifier, code) {
    this.enqueue(modifier, true, ShiftLeadCycles);
    this.tap(code);
    this.enqueue(modifier, false, ShiftTailCycles);
  }
  /**
   * 画面の SHIFT・CTRL：次のキーまで押したままにする（もう一度押すと離す。指を離したときは modifierUp）。
   * @param {string} name "SHIFT" か "CTRL"。
   */
  toggleModifier(name) {
    const code = Codes[name];
    const down = !this.held.has(code);
    if (down) this.held.add(code);
    else this.held.delete(code);
    this.pressing = down ? code : -1;
    this.pressingWithKey = this.holding.size > 0;
    this.enqueue(code, down, down ? ShiftLeadCycles : ModifierCycles);
    this.next();
    this.show(name, down);
  }
  /**
   * 画面の SHIFT・CTRL から指を離したとき：ゲームの操作として押していたなら離す。
   * 短く押しただけなら、次のキーまで押したままにする（toggleModifier）。
   * @param {string} name "SHIFT" か "CTRL"。
   * @param {boolean} longPress 長く押していたか。
   */
  modifierUp(name, longPress) {
    const code = Codes[name];
    if (this.pressing !== code) return;
    this.pressing = -1;
    if (!this.held.has(code) || !(this.pressingWithKey || longPress)) return;
    this.held.delete(code);
    this.enqueue(code, false, ModifierCycles);
    this.next();
    this.show(name, false);
  }
  /**
   * 前のキーの時間が過ぎていれば、待ち行列の次の操作を本体へ送る。
   * @returns {boolean} 送ったら true。本体がない、まだ待っている、待ち行列が空なら false。
   */
  next() {
    const core = this.getCore();
    if (!core || this.wait !== 0 || this.settling) return false;
    if (this.queue.length === 0) {
      this.pasting = null;
      return false;
    }
    const op = this.queue.shift();
    if (op.newLine) {
      if (!this.pasting) return true;
      this.settling = { quiet: 0, last: -1, left: LineLimitCycles };
      this.pasting.learnt = this.pasting.seen >= LearnCycles;
      return true;
    }
    core.key(op.code, op.down);
    this.wait = op.cycles;
    this.show(NameOf(op.code), op.down);
    return true;
  }
  /**
   * by が離されるまで本体のキーを押したままにする。
   * 本体がないとき、同じ by で押したままのキーがあるときは何もしない。
   * @param {string} by 押している元を見分ける名前（PC のキーの KeyboardEvent.code、ポインターなら "p"＋pointerId）。
   * @param {number} code キーコード。
   * @param {number} [modifier=-1] 一緒に押したままにするキー（SHIFT・CTRL）のキーコード。なければ -1。
   */
  hold(by, code, modifier = -1) {
    if (!this.getCore() || this.holding.has(by)) return;
    // 前のキーを離す前に次のキーを押しても、前のキーの SHIFT が次の文字にかからないようにする。
    for (const key of this.holding.values())
      if (key.modifier >= 0 && key.modifier !== modifier) {
        this.enqueue(key.modifier, false, ShiftTailCycles);
        key.modifier = -1;
      }
    if (modifier >= 0) this.enqueue(modifier, true, ShiftLeadCycles);
    this.enqueue(code, true, KeyDownCycles);
    this.holding.set(by, { code, modifier });
    this.next();
  }
  /**
   * hold() で押したままにしたキーを離す（一緒に押したキーも離す）。by で押していなければ何もしない。
   * @param {string} by hold() に渡した名前。
   */
  unhold(by) {
    const key = this.holding.get(by);
    if (!key) return;
    this.holding.delete(by);
    this.enqueue(key.code, false, KeyUpCycles);
    if (KeyInput.changesMode(key.code)) this.enqueue(key.code, false, ModeSettleCycles);
    if (key.modifier >= 0) this.enqueue(key.modifier, false, ShiftTailCycles);
    this.releaseHeld();
    this.next();
  }
  /** hold() で押したままのキーをすべて離す（ウィンドウから離れたときなど）。 */
  unholdAll() {
    for (const by of [...this.holding.keys()]) this.unhold(by);
  }
  /**
   * 待ち行列と押したままのキーをすべて捨て、本体のキーをすぐにすべて離す（リセットや初期化の前）。
   */
  clear() {
    for (const name of Object.keys(Codes)) this.show(name, false);
    this.holding.clear();
    this.getCore()?.release();
    this.held.clear();
    this.pressing = -1;
    this.queue = [];
    this.wait = 0;
    this.overrun = 0;
    this.pasting = this.settling = null;
  }
  /**
   * 待ち行列を進めながら cycles サイクル実行する（前の実行で行き過ぎた分を引く）。
   * 本体がなければ何もしない。
   * @param {number} cycles 実行するサイクル数。
   * @throws {Error} CPU のエラーで止まったとき（Core.run の例外がそのまま出る）。
   */
  run(cycles) {
    const core = this.getCore();
    if (!core) return;
    let left = cycles - this.overrun;
    while (left > 0) {
      this.next();
      let batch = this.wait > 0 ? Math.min(left, this.wait) : left;
      if (this.pasting) batch = Math.min(batch, SampleCycles);
      const before = core.cycles;
      core.run(batch);
      const ran = core.cycles - before;
      left -= ran;
      if (this.wait > 0) this.wait = Math.max(0, this.wait - ran);
      if (this.pasting) this.watch(core.reg(RegP), ran);
    }
    this.overrun = -left;
  }
  /**
   * 貼り付けの間、実行中の番地を見る：初めの行を打っている間は覚え、行の処理を待っている間は、終わったかを見分ける。
   * @param {number} place 実行中の番地。
   * @param {number} ran 前に見てから進んだサイクル数。
   */
  watch(place, ran) {
    const { pasting, settling } = this;
    if (!settling) {
      if (!pasting.learnt) pasting.places.add(place);
      pasting.seen += ran;
      return;
    }
    if (settling.left <= RelearnCycles) pasting.places.add(place);
    else if (!pasting.places.has(place)) settling.quiet = 0;
    else if (place !== settling.last) settling.quiet += ran; // 同じ番地のままなのは、RAM をまとめて動かしているとき
    settling.last = place;
    settling.left -= ran;
    if (settling.quiet >= QuietCycles || settling.left <= 0) this.settling = null;
  }
  /**
   * 1文字を打つ（SHIFT が要る文字は SHIFT と一緒に押す）。
   * @param {string} ch 1文字。
   * @returns {boolean} 打てたら true。本体のキーで打てない文字なら false（何もしない）。
   */
  character(ch) {
    const key = characterKey(ch);
    if (!key) return false;
    if (key.modifier >= 0) this.tapWith(key.modifier, key.code);
    else this.tap(key.code);
    return true;
  }
  /**
   * 文字列をキー入力として送る（改行は ENTER、タブは空白4つ、対応しない文字は省く）。ENTER のあとに続きがあれば、
   * ROM がその行を処理し終えるのを待ってから打つ。
   * @param {string} text 送る文字列（改行は CR LF・CR・LF のどれでもよい）。
   * @returns {{queued: number, skipped: number}} queued：待ち行列に入れた文字の数（タブは 4、改行は 1 と数える）。
   *   skipped：打てずに省いた文字の数。
   */
  paste(text) {
    let queued = 0,
      skipped = 0,
      entered = false, // 前の文字が ENTER か
      last = -1; // 前の文字のキー
    this.pasting ??= { places: new Set(), seen: 0, learnt: false };
    for (const ch of text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ")) {
      if (entered) this.queue.push({ newLine: true, cycles: 0 });
      entered = ch === "\n";
      if (ch === "\n") {
        this.tap(Codes.ENTER);
        queued++;
        continue;
      }
      const code = characterKey(ch)?.code ?? -1;
      if (code >= 0 && code === last) this.enqueue(code, false, RepeatCycles);
      last = code;
      if (this.character(ch)) queued++;
      else skipped++;
    }
    return { queued, skipped };
  }
}
