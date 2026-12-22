// SPDX-License-Identifier: GPL-2.0-or-later
// 内蔵の本体のキー：行列の走査、SHIFT・CTRL・2ndF・HYP、CAPS、ローマ字かな、キーバッファ。
//
// 速いタイマーのたびに行列を見て、押した・離したを行列コードにして並び（events）に入れる。読むほうは、それを
// 「文字 1 バイト」か「2 バイトのコード（00h と番号）」に直す。
import { KeyTableSize } from "./image.js";
import { codesOf } from "./bytes.js";
import { Im, PowerOff, Tick } from "./cpu.js";
import { Sys } from "./screen.js";
import { HardwareToMatrix, InkeyTable, KanaRows, KeyTables } from "./tables.js";

const RepeatDelay = 0xbfcba,
  RepeatRate = 0xbfcbb,
  BreakFlag = 0xbfcbe;
/** 行列コード。 */
const Shift = 1,
  Control = 2,
  Break = 3,
  Off = 4,
  SecondF = 0x0a,
  Hyp = 0x50,
  FirstRepeat = 0x10;
/** 2 バイトのコードの番号。 */
export const Code = {
  Off: 0x04,
  Basic: 0x05,
  Menu: 0x06,
  Kana: 0x07,
  Caps: 0x09,
  Sleep: 0x0f,
  ShiftBasic: 0x25,
  ShiftKana: 0x27,
};
/** 表示シンボル（Sys.Shift）のビット。 */
export const Lamp = { Small: 1, Kana: 2, Hyp: 4, Caps: 8, Second: 0x10 };
const MostEvents = 15,
  MostFeed = 32;
/** PF キーの文字列を入れたあとに、たまっていてよい文字の数（自分を呼ぶ PF キーで、増え続けないようにする）。 */
const MostExpanded = 256;
const Vowels = [0x41, 0x49, 0x55, 0x45, 0x4f]; // A I U E O
const [N, M] = [0x4e, 0x4d];
const SmallTsu = 0xaf,
  KanaN = 0xdd;

/** KeyTables の表の番号（1 バイト目の表。2 バイト目の表はその次）。 */
const Plain = 0,
  Shifted = 2,
  Controlled = 4;
const lookUp = (table, code) => KeyTables[table * KeyTableSize + code];

/**
 * PF キーの番号。
 * @param {number} b 2 バイトのコードの番号。
 * @returns {number} 1〜10。PF キーのコードでなければ 0。
 */
export const functionKey = b => (b >= 0x13 && b <= 0x17 ? b - 0x12 : b >= 0x33 && b <= 0x37 ? b - 0x2d : 0);

/**
 * 小さいカナ（小さい字がなければそのまま）。
 * @param {number} code カナ。
 * @returns {number}
 */
function smallKana(code) {
  if (code >= 0xb1 && code <= 0xb5) return code - 0x0a;
  if (code === 0xc2) return SmallTsu;
  return code >= 0xd4 && code <= 0xd6 ? code - 0x28 : code;
}

/** キーボード。 */
export class Keys {
  /** @param {import("./machine.js").BuiltinCore} m 本体。 */
  constructor(m) {
    this.m = m;
    this.reset();
  }
  /** 初めの状態にする。 */
  reset() {
    this.rows = new Uint8Array(12);
    this.events = [];
    this.repeat = 0; // くり返している行列コード（0 はなし）
    this.repeatLeft = 0;
    this.shift = 0; // ビット 0 SHIFT、1 CTRL
    /** 打ったことにする文字（KEY 0、IOCS 44h、カナの処理、PF キー）。 */
    this.feed = [];
    this.kana = []; // ためている子音
    /** ON/BRK が押された。 */
    this.broken = false;
    /** キーを待っているか（自動で電源を切る時間を数える）。 */
    this.waiting = false;
    /** 点滅の位相（遅いタイマーで変わる）。 */
    this.blink = false;
  }
  /** 保存する状態。 */
  state() {
    const { rows, events, repeat, repeatLeft, shift, feed, kana, broken } = this;
    return { rows: [...rows], events, repeat, repeatLeft, shift, feed, kana, broken };
  }
  /** 保存した状態に戻す。 */
  restore(state) {
    this.reset();
    Object.assign(this, state, { rows: Uint8Array.from(state.rows) });
  }

  // ---- 走査（速いタイマー） --------------------------------------------------------------------
  /** 行列を見て、変わったキーを並びに入れる。 */
  scan() {
    const { m, rows } = this;
    for (let row = 0; row < 12; row++) {
      const now = m.heap[m.keysAt + row],
        changed = now ^ rows[row];
      if (!changed) continue;
      rows[row] = now;
      for (let bit = 0; bit < 8; bit++) {
        if (!(changed & (1 << bit))) continue;
        const code = HardwareToMatrix[row * 8 + bit];
        if (code === 0xff) continue;
        if (now & (1 << bit)) this.pressed(code);
        else {
          if (this.repeat === code) this.repeat = 0;
          this.add(code | 0x80);
        }
      }
    }
    if (this.repeat && --this.repeatLeft <= 0) {
      this.repeatLeft = m.r8(RepeatRate);
      this.add(this.repeat);
    }
  }
  /** キーが押された。 @param {number} code 行列コード。 */
  pressed(code) {
    const { m } = this;
    if (code === Break) {
      m.w8(BreakFlag, m.r8(BreakFlag) | 0x80);
      this.broken = true;
      this.feed = []; // 自分を呼ぶ PF キーも止める
    }
    this.add(code);
    if (code < FirstRepeat) return;
    this.repeat = code;
    this.repeatLeft = m.r8(RepeatDelay);
  }
  /** 並びの後ろに入れる（いっぱいなら捨てる）。 */
  add(event) {
    if (this.events.length < MostEvents) this.events.push(event);
  }
  /** SHIFT と CTRL の状態を、今押されているかに合わせる。 */
  syncShift() {
    this.shift = this.rows[0] >> 6;
  }
  /** 次の行列コード（なければ null）。 @returns {number | null} */
  event() {
    if (this.events.length) return this.events.shift();
    this.syncShift();
    return null;
  }
  /** ためたキーを捨てる。 */
  flush() {
    this.events = [];
    this.syncShift();
  }
  /** ON/BRK が押されていたら、印を消して true。 */
  takeBreak() {
    const { broken, m } = this;
    this.broken = false;
    if (broken) m.w8(BreakFlag, m.r8(BreakFlag) & 0x7f);
    return broken;
  }
  /** 押されているキーの、INKEY$ の文字。1 つだけ押しているときのほかは 0。 @returns {number} */
  inkey() {
    let found = -1;
    for (let row = 0; row < 12; row++) {
      const bits = this.rows[row];
      if (!bits) continue;
      if (found >= 0 || bits & (bits - 1)) return 0;
      found = row * 8 + Math.log2(bits);
    }
    if (found < 0) return 0;
    const code = HardwareToMatrix[found];
    return code < KeyTableSize ? InkeyTable[code] : 0;
  }

  // ---- 文字として読む --------------------------------------------------------------------------
  /**
   * 待たずに 1 つ読む。
   * @param {{raw?: boolean, off?: boolean}} [mode] raw：打ったままのキー（CAPS とカナを処理せず、feed も見ない）。
   *   off：OFF キーもコードとして返す。
   * @returns {{a: number, b: number} | "off" | null} a が 0 なら b が 2 バイトのコードの番号。"off"：電源を切る。
   */
  poll(mode = {}) {
    for (;;) {
      if (!mode.raw && this.feed.length) {
        const a = this.feed.shift();
        return { a, b: a || !this.feed.length ? 0 : this.feed.shift() };
      }
      const code = this.event();
      if (code === null) return null;
      const key = this.translate(code, mode);
      if (key === null) continue;
      if (key === "off" || mode.raw) return key;
      const out = this.cook(key, mode);
      if (out) return out;
    }
  }
  /**
   * 1 つ読む（押されるまで待つ）。
   * @param {{raw?: boolean, off?: boolean, lamps?: boolean, prompt?: boolean, idle?: () => void}} [mode]
   *   lamps：CAPS とカナのキーも返す。prompt：OFF キーをコードとして返す。idle：待つ間、毎回呼ぶ関数（カーソルの点滅）。
   * @returns {Generator<unknown, {a: number, b: number}>}
   */
  *get(mode = {}) {
    const { system } = this.m;
    system.resetPowerOff();
    this.waiting = true;
    try {
      for (;;) {
        const key = this.poll(mode);
        if (key && key !== "off") return key;
        if (key === "off" || system.timeToSleep) {
          if (mode.raw) return { a: 0, b: Code.Sleep };
          if (mode.prompt && key === "off") return { a: 0, b: Code.Off };
          yield* this.powerOff();
          continue;
        }
        mode.idle?.();
        yield Tick;
      }
    } finally {
      this.waiting = false;
    }
  }
  /** 行列コードを待つ。 @returns {Generator<unknown, number>} */
  *getEvent() {
    const { system } = this.m;
    system.resetPowerOff();
    this.waiting = true;
    try {
      for (;;) {
        const code = this.event();
        if (code !== null) return code;
        if (system.timeToSleep) return Code.Sleep;
        yield Tick;
      }
    } finally {
      this.waiting = false;
    }
  }
  /** 電源を切り、ON/BRK で入るまで待つ（画面はそのまま残る）。 */
  *powerOff() {
    const { m } = this;
    m.mod._e500_lcd_command(m.handle, 0x3e);
    m.wi8(Im.EOL, m.i8(Im.EOL) & 0xef);
    m.basic.answer = null;
    yield PowerOff;
    yield* this.wake();
  }
  /** ON/BRK で電源が入った：画面を点け、キーが離れるのを待つ（電源を切ったまま保存した状態を戻したときも、ここから）。 */
  *wake() {
    const { m } = this;
    m.wi8(Im.EOL, m.i8(Im.EOL) | 0x10);
    m.mod._e500_lcd_command(m.handle, 0x3f);
    yield Tick;
    while (m.heap[m.keysAt + 11] & 2) yield Tick;
    yield Tick;
    this.repeat = 0;
    this.takeBreak();
    this.flush();
    m.system.resetPowerOff();
  }
  /**
   * 行列コードを、文字か 2 バイトのコードにする。
   * @returns {{a: number, b: number} | "off" | null} 何も出ないキーは null。
   */
  translate(code, { off }) {
    const lamps = this.m.r8(Sys.Shift);
    if (code & 0x80) {
      code &= 0x7f;
      if (code === Shift) this.shift &= ~1;
      else if (code === Control) this.shift &= ~2;
      return null;
    }
    if (code === Shift || code === Control) {
      this.shift |= code === Shift ? 1 : 2;
      return null;
    }
    const held = this.shift & 3;
    if (code === SecondF) {
      if (!held) this.lamp(lamps ^ Lamp.Second);
      return null;
    }
    if (code === Off && !off && !held) return "off";
    if (code >= KeyTableSize) return null;
    if (code === Hyp) {
      if (this.shift & 1) this.lamp(lamps | Lamp.Hyp | Lamp.Second);
      else if (!held) this.lamp(lamps ^ Lamp.Hyp);
      return null;
    }
    if (lamps & (Lamp.Hyp | Lamp.Second)) this.lamp(lamps & ~(Lamp.Hyp | Lamp.Second));
    const table = this.shift & 2 ? Controlled : held || lamps & Lamp.Second ? Shifted : Plain,
      a = lookUp(table, code);
    if (a) return { a, b: 0 };
    const b = lookUp(table + 1, code);
    if (!b) return null;
    const base = b & 0xdf;
    return { a: 0, b: lamps & Lamp.Hyp && !held && base >= 0x81 && base <= 0x83 ? b + 0x13 : b };
  }
  /** 表示シンボルのシフトのバイトを変える。 @param {number} value */
  lamp(value) {
    this.m.screen.symbol(Sys.Shift, 0xff, value);
  }

  // ---- CAPS とカナ -----------------------------------------------------------------------------
  /**
   * 打ったキーに CAPS とカナを働かせる。
   * @returns {{a: number, b: number} | null} 文字を feed に入れたときと、何も出ないときは null。
   */
  cook({ a, b }, mode = {}) {
    const lamps = this.m.r8(Sys.Shift),
      kana = lamps & Lamp.Kana;
    if (!a) {
      if (b === Code.Caps || b === Code.Kana) {
        if (b === Code.Kana) {
          this.kana = [];
          this.lamp((lamps ^ Lamp.Kana) & ~Lamp.Small);
        } else this.lamp(lamps ^ (kana ? Lamp.Small : Lamp.Caps));
        return mode.lamps ? { a, b } : null;
      }
      if (!kana) return { a, b };
      if (b === Code.ShiftKana) return this.flushKana(0xb0);
      this.dropKana();
      return { a, b };
    }
    const letter = a >= 0x41 && a <= 0x5a;
    if (!kana) return { a: letter && !(lamps & Lamp.Caps) ? a | 0x20 : a, b: 0 };
    if (letter) return this.romaji(a);
    if (a === 0x7f || (a < 0x20 && a !== 0x0d)) {
      this.dropKana();
      return { a, b: 0 };
    }
    return this.flushKana(a === 0x2c ? 0xa4 : a === 0x2e ? 0xa1 : a);
  }
  /** ためた子音と、小さい文字の指定を捨てる。 */
  dropKana() {
    this.kana = [];
    this.smallOff();
  }
  /** 小さい文字の指定を消す。 */
  smallOff() {
    const lamps = this.m.r8(Sys.Shift);
    if (lamps & Lamp.Small) this.lamp(lamps & ~Lamp.Small);
  }
  /** 文字を出す。ためているのが N か M なら、先に「ン」を出す。 @param {number} code */
  flushKana(code) {
    const n = this.kana.length === 1 && (this.kana[0] === N || this.kana[0] === M);
    this.dropKana();
    this.feed.unshift(...(n ? [KanaN, code] : [code]));
    return null;
  }
  /** 子音の並びの行（ア〜オ段のカナ 3 バイトずつ。なければ null）。 */
  kanaRow([first = 0, second = 0]) {
    for (let at = 0; KanaRows[at] !== 0xff; at += 17)
      if (KanaRows[at] === first && KanaRows[at + 1] === second) return KanaRows.subarray(at + 2, at + 17);
    return null;
  }
  /** カナの入力の英字。 @param {number} letter */
  romaji(letter) {
    const vowel = Vowels.indexOf(letter);
    if (vowel >= 0) {
      const row = this.kanaRow(this.kana);
      let out = [...row.subarray(vowel * 3, vowel * 3 + 3)].filter(Boolean);
      if (out.length === 1 && this.m.r8(Sys.Shift) & Lamp.Small) out = [smallKana(out[0])];
      this.dropKana();
      this.feed.unshift(...out);
      return null;
    }
    const [first] = this.kana,
      nasal = first === N || first === M;
    if (this.kana.length === 1 && this.kanaRow([first, letter])) this.kana.push(letter);
    else {
      if (this.kana.length === 1 && (nasal || first === letter)) {
        this.smallOff();
        this.feed.unshift(nasal ? KanaN : SmallTsu);
      }
      this.kana = [letter];
    }
    return null;
  }

  // ---- 打ったことにする ------------------------------------------------------------------------
  /** 文字を、次に打ったことにする。 @param {ArrayLike<number>} codes */
  type(codes) {
    this.feed = [...codes].slice(0, MostFeed);
  }
  /** PF キーの文字列を、次に打ったことにする（自分を呼ぶ PF キーもあるので、続けて呼ぶ側は Tick を待つ）。 @param {string} text */
  expand(text) {
    this.feed = [...codesOf(text), ...this.feed].slice(0, MostExpanded);
  }
  /** 読んだキーを戻す（次に、もう一度返る）。 @param {{a: number, b: number}} key */
  unget({ a, b }) {
    this.feed.unshift(...(a ? [a] : [0, b]));
  }
}
