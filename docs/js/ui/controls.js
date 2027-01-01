// SPDX-License-Identifier: GPL-2.0-or-later
// 本体のキーを押す 3 つの方法：画面のタッチ・クリック、PC のキーボード（貼り付けも）、コントローラー
// （「ゲーム」の表示のボタンも）。
import { bindingCodes } from "../bindings.js";
import { connectedPads, pressedControls } from "../gamepad.js";
import { Codes, characterKey } from "../keyboard.js";
import { tr } from "../lang.js";
import { $ } from "./dom.js";
import { bindings } from "./keysettings.js";
import { app, input, screen } from "./machine.js";
import { notify } from "./message.js";
import { resetPin } from "./toolbar.js";
import { touchControls } from "./touchpad.js";
import { leaveScreenOnly } from "./view.js";
import { unlockSound } from "./volume.js";

// ---- タッチ・クリック -------------------------------------------------------------------------
/** 画面だけの表示で、ダブルタップを見分けるための前のタップ。 */
let lastTap = { t: 0, x: 0, y: 0 };
const canvas = $("lcd");
/** 画面の SHIFT・CTRL をこれより長く押したら、指を離したときに離す（ミリ秒）。 */
const LongPressMs = 400;
/** ポインターごとの、押している画面の SHIFT・CTRL と押した時刻（pointerId → {id, at}）。 */
const modifierPointers = new Map();

canvas.addEventListener("pointerdown", e => {
  e.preventDefault();
  document.activeElement?.blur(); // 表示の選択欄などに残っていると、PC のキーボードで打てない
  unlockSound();
  const rect = canvas.getBoundingClientRect(),
    key = screen.hit(e.clientX - rect.left, e.clientY - rect.top);
  if (!key && screen.screenOnly) {
    // 画面だけの表示では、ダブルクリック・ダブルタップで元の表示に戻る。
    const near = Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40;
    if (e.timeStamp - lastTap.t < 400 && near) {
      lastTap.t = 0;
      leaveScreenOnly();
      return;
    }
    lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
  }
  if (!key || !app.core) return;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {}
  navigator.vibrate?.(8);
  if (key.id === "RESET") {
    resetPin();
    return;
  }
  if (key.id === "SHIFT" || key.id === "CTRL") {
    input.toggleModifier(key.id);
    modifierPointers.set(e.pointerId, { id: key.id, at: e.timeStamp });
    return;
  }
  input.hold("p" + e.pointerId, Codes[key.id]);
});

/**
 * ポインターを離したとき：そのポインターで押していた本体のキーを離す。
 * @param {PointerEvent} e
 */
const release = e => {
  input.unhold("p" + e.pointerId);
  const modifier = modifierPointers.get(e.pointerId);
  if (!modifier) return;
  modifierPointers.delete(e.pointerId);
  input.modifierUp(modifier.id, e.timeStamp - modifier.at >= LongPressMs);
};

canvas.addEventListener("pointerup", e => {
  unlockSound(); // タッチでは、離したときに初めて利用者の操作とみなされ、音を出せる
  release(e);
});

$("touchPad").addEventListener("pointerup", unlockSound);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("contextmenu", e => e.preventDefault());

// ---- PC のキーボード ---------------------------------------------------------------------------
/** 貼り付けで一度に打ち込む文字の数の上限。 */
const MaxPaste = 4096;

/**
 * PC のキーが入力欄やダイアログに向いているか（そのときは本体へ送らない）。
 * @returns {boolean | Element | null} 入力欄にフォーカスがあれば true、開いたダイアログがあればその要素
 *   （どちらも真として使う）。どちらでもなければ null。
 */
const typingElsewhere = () => {
  const focused = document.activeElement;
  return (
    (focused && (focused.tagName === "INPUT" || focused.tagName === "TEXTAREA" || focused.tagName === "SELECT")) ||
    document.querySelector("dialog[open]")
  );
};

/**
 * どの PC のキーかを見分ける名前。画面のキーボードなど、code のないキーは文字で見分ける。
 * @param {KeyboardEvent} e
 * @returns {string}
 */
const keySource = e => e.code || e.key.toLowerCase();

/**
 * PC の Shift だけで本体の SHIFT を押したままにしているか。
 * @returns {boolean}
 */
const pcShiftHeld = () => input.holding.has("ShiftLeft") || input.holding.has("ShiftRight");

/** PC の Shift だけで押したままにしている本体の SHIFT を離す（文字や貼り付けの前）。 */
const releasePcShift = () => {
  if (!pcShiftHeld()) return;
  input.unhold("ShiftLeft");
  input.unhold("ShiftRight");
};

window.addEventListener("keydown", e => {
  if (typingElsewhere() || e.altKey || e.metaKey) return;
  unlockSound();
  if (e.ctrlKey && (e.key === "v" || e.key === "V")) return; // 貼り付けは paste で受ける
  // PC の Shift だけでも本体の SHIFT を押したままにする（ボタンとして読むゲームのため）。文字を打てば先に離す。
  if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
    if (!e.ctrlKey && !e.repeat) input.hold(e.code, Codes.SHIFT);
    return;
  }
  if (e.ctrlKey && /^Key[A-Z]$/.test(e.code)) {
    e.preventDefault();
    if (!e.repeat) input.hold(keySource(e), Codes[e.code[3]], Codes.CTRL);
    return;
  }
  // 割り当てのあるキー（「キーの割り当て」で変えられる）。テンキーの Enter などは key の名前で見つかる。
  const bound = bindingCodes(bindings.keys[e.code] || bindings.keys[e.key]);
  if (bound) {
    e.preventDefault();
    if (e.repeat) return;
    let { modifier } = bound;
    if (modifier < 0 && e.ctrlKey) modifier = Codes.CTRL;
    else if (modifier < 0 && e.shiftKey && !pcShiftHeld()) modifier = Codes.SHIFT;
    input.hold(keySource(e), bound.code, modifier);
    return;
  }
  if (e.key.length === 1 && !e.ctrlKey) {
    e.preventDefault();
    if (e.repeat) return;
    releasePcShift(); // 文字が SHIFT の有無を表している（Shift＋Q は Q で、本体の SHIFT＋Q の ! ではない）
    const key = characterKey(e.key);
    if (key) input.hold(keySource(e), key.code, key.modifier);
    else
      notify(
        tr(
          `この文字は打てません: ${e.key}（画面の SHIFT と本体のキーで入力してください）`,
          `Cannot type ${e.key} from here (use SHIFT and the keys on the screen).`,
        ),
      );
  }
});

window.addEventListener("keyup", e => input.unhold(keySource(e)));

// 離れている間にキーを離しても知らせは来ないので、先に離しておく。
window.addEventListener("blur", () => input.unholdAll());
document.addEventListener("visibilitychange", () => document.hidden && input.unholdAll());

window.addEventListener("paste", e => {
  if (typingElsewhere() || !app.core) return;
  const text = e.clipboardData?.getData("text");
  if (!text) return;
  e.preventDefault();
  releasePcShift();
  const { queued, skipped } = input.paste(text.slice(0, MaxPaste));
  let skippedNote = skipped
    ? tr(` 打てない ${skipped}文字は省きました。`, ` Left out ${skipped} that cannot be typed.`)
    : "";
  if (text.length > MaxPaste)
    skippedNote += tr(
      ` 一度に打てるのは ${MaxPaste}文字までなので、残りの ${text.length - MaxPaste}文字は省きました（長いプログラムは LOAD で読み込めます）。`,
      ` Only ${MaxPaste} characters go at once, so the other ${text.length - MaxPaste} were left out (use LOAD for a long program).`,
    );
  notify(tr(`${queued}文字をキー入力へ送りました。`, `Sent ${queued} characters to the keyboard.`) + skippedNote);
});

// ---- コントローラー ---------------------------------------------------------------------------
/**
 * コントローラーで押しているボタンを、本体のキーにする（毎フレーム呼ぶ）。
 * 同じキーに割り当てたボタン（十字キーとスティックなど）は、どれかを押している間、そのキーを 1 つ押す。
 * 使わない設定のとき、ダイアログを開いているとき、ページが前にないときは、押していないことにする。
 * 「ゲーム」の表示のボタンは、コントローラーを使わない設定でも使える。
 */
export function pollPads() {
  const active = bindings.usePad && !typingElsewhere() && document.hasFocus();
  const controls = active ? connectedPads().flatMap(pad => [...pressedControls(pad)]) : [];
  const touched = touchControls();
  if (!typingElsewhere()) controls.push(...touched);
  const wanted = new Set(controls.map(name => bindings.pad[name]).filter(Boolean));
  for (const by of [...input.holding.keys()]) if (by.startsWith("pad:") && !wanted.has(by.slice(4))) input.unhold(by);
  for (const binding of wanted) {
    const codes = bindingCodes(binding);
    if (codes) input.hold("pad:" + binding, codes.code, codes.modifier);
  }
}

window.addEventListener("gamepadconnected", e =>
  notify(tr(`コントローラーをつなぎました：${e.gamepad.id}`, `Controller connected: ${e.gamepad.id}`)),
);

window.addEventListener("gamepaddisconnected", () =>
  notify(tr("コントローラーが外れました。", "Controller disconnected.")),
);
