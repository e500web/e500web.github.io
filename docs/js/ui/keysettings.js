// SPDX-License-Identifier: GPL-2.0-or-later
// 「キーの割り当て」の画面（dlgKeys）。変えたらすぐに使い、この端末のブラウザに保存する。タブが 2 つある：
//   PC のキーボード … PC にはない本体のキーを並べ、それを押す PC のキーを横に出す
//   コントローラー … コントローラーのボタンを並べ、どの本体のキーにするかを横で選ぶ
import {
  DefaultKeyMap,
  PadPresets,
  bindingLabel,
  joinBinding,
  keyGroups,
  keyGroupsNotOnPc,
  keyLabel,
  pcKeyLabel,
  repairMap,
  splitBinding,
} from "../bindings.js";
import { connectedPads, controlLabel, controlsOf, pressedControls } from "../gamepad.js";
import { NameOf, characterKey } from "../keyboard.js";
import { tr } from "../lang.js";
import * as store from "../store.js";
import { $, onClick } from "./dom.js";

/**
 * いまの割り当て。keys：PC のキー → 本体のキー、pad：コントローラーのボタン → 本体のキー、usePad：コントローラーを使うか、
 * marks：割り当てた記号のキーの、PC での刻印（キーボードの種類で違うので、押されたときに覚える）。
 */
export const bindings = { keys: { ...DefaultKeyMap }, pad: { ...PadPresets.numeric }, usePad: true, marks: {} };
/** 割り当てを保存する。 */
const save = () => store.set("bindings", structuredClone(bindings));

/**
 * 保存してある割り当てを読む（なければ初めの設定のまま）。
 * @returns {Promise<void>}
 */
export async function loadBindings() {
  const saved = await store.get("bindings");
  if (!saved) return;
  bindings.keys = repairMap(saved.keys, DefaultKeyMap);
  bindings.pad = repairMap(saved.pad, PadPresets.numeric);
  bindings.usePad = saved.usePad !== false;
  bindings.marks = saved.marks ?? {};
}

/** コントローラーのタブを出しているか（出していなければ、PC のキーボードのタブ）。 */
let padTab = false;
/** 次に押す PC のキーを待っている、割り当て先の本体のキー。待っていなければ ""。 */
let waiting = "";
/** いま押している PC のキーの、本体のキー（その行に色を付ける）。 */
let pressedKey = "";
/** 1 つ前のフレームで押していたコントローラーのボタン。 */
let pressedPad = new Set();

// ---- PC のキーボードの表 -----------------------------------------------------------------------
/**
 * 画面に出す、PC のキーの名前。
 * @param {string} code KeyboardEvent.code。
 * @returns {string}
 */
const markOf = code => bindings.marks[code] ?? pcKeyLabel(code);

/**
 * 割り当てをしなくても、その本体のキーを押せる PC のキー（同じ文字のキー）。
 * @param {string} binding 本体のキー。
 * @returns {string} PC のキーの名前。なければ ""。
 */
function sameCharacter(binding) {
  if (binding === "SPACE") return "Space" in bindings.keys ? "" : "Space";
  if (binding.length !== 1) return "";
  const moved = Object.keys(bindings.keys).some(code => !code.startsWith("Numpad") && markOf(code) === binding);
  return moved ? "" : binding;
}

/**
 * PC のキーを押したときに、割り当てなしでも押される本体のキー。
 * @param {KeyboardEvent} e 押したキー。
 * @returns {string} 割り当ての名前（"SHIFT+Q" など）。なければ ""。
 */
function characterBinding(e) {
  const key = e.key.length === 1 && characterKey(e.key);
  return key ? joinBinding(key.modifier < 0 ? "" : NameOf(key.modifier), NameOf(key.code)) : "";
}

/**
 * 割り当てられているキーの札。
 * @param {string} text 名前。
 * @param {(() => void) | null} remove 外すときに呼ぶ関数（外せない札なら null）。
 * @returns {HTMLElement}
 */
function chip(text, remove) {
  const element = document.createElement(remove ? "button" : "span");
  element.className = "chip";
  element.textContent = remove ? `${text} ✕` : text;
  if (remove) {
    element.type = "button";
    element.title = tr("この割り当てを外す", "Remove this binding");
    element.addEventListener("click", () => {
      remove();
      save();
      showKeyRows();
    });
  }
  return element;
}

/**
 * 1 つの本体のキーの行を作る：本体のキー、割り当てられている PC のキーの札、「＋」。
 * @param {string} binding 本体のキー（"SHIFT+A" なら一緒に押す）。
 * @returns {HTMLTableRowElement}
 */
function keyRow(binding) {
  const row = document.createElement("tr"),
    cap = document.createElement("kbd"),
    add = document.createElement("button"),
    here = waiting === binding,
    same = sameCharacter(binding);
  row.dataset.binding = binding;
  cap.textContent = bindingLabel(binding);
  row.insertCell().append(cap);
  const cell = row.insertCell();
  if (same) cell.append(chip(same, null));
  for (const code of codesOf(bindings.keys, binding)) cell.append(chip(markOf(code), () => delete bindings.keys[code]));
  add.type = "button";
  add.className = here ? "add primary" : "add";
  add.textContent = here ? tr("押してください…", "Press it…") : "＋";
  add.title = here
    ? tr("やめる", "Cancel")
    : tr(`${bindingLabel(binding)} にする PC のキーを足す`, `Add a PC key for ${bindingLabel(binding)}`);
  add.addEventListener("click", () => wait(here ? "" : binding));
  cell.append(add);
  return row;
}

/**
 * 本体のキーに割り当てられている PC のキー。
 * @param {Record<string, string>} map 割り当て。
 * @param {string} binding 本体のキー。
 * @returns {string[]} KeyboardEvent.code。
 */
const codesOf = (map, binding) =>
  Object.keys(map)
    .filter(code => map[code] === binding)
    .sort();

/**
 * PC にもある本体のキーのうち、押す PC のキーが初めの設定と違うもの（F1 をほかの本体のキーに使ったときの PF1 など）。
 * 元に戻せるように、これだけは表に出す。
 * @param {string[]} shown もう表に出している本体のキー。
 * @returns {string[]}
 */
function changedKeys(shown) {
  const all = [...keyGroups().flatMap(([, names]) => names), ...Object.values(bindings.keys)];
  return [...new Set(all)].filter(binding => {
    if (shown.includes(binding)) return false;
    const typed = binding === "SPACE" || binding.length === 1;
    if (typed && !sameCharacter(binding)) return true;
    return codesOf(bindings.keys, binding).join() !== codesOf(DefaultKeyMap, binding).join();
  });
}

/** PC のキーボードの表を作り直す。 */
function showKeyRows() {
  const groups = keyGroupsNotOnPc(),
    changed = changedKeys(groups.flatMap(([, names]) => names));
  if (changed.length) groups.unshift([tr("初めの設定から変えたキー", "Changed from the defaults"), changed]);
  $("keyRows").replaceChildren(
    ...groups.flatMap(([title, names]) => {
      const heading = document.createElement("tr"),
        cell = document.createElement("th");
      cell.colSpan = 2;
      cell.textContent = title;
      heading.append(cell);
      return [heading, ...names.map(keyRow)];
    }),
  );
  markRows();
}

// ---- コントローラーの表 ------------------------------------------------------------------------
/**
 * コントローラーの 1 つのボタンの行を作る：ボタンの名前、一緒に押すキー（SHIFT・CTRL）、本体のキー。
 * @param {string} name ボタンの名前（gamepad.js の controlsOf()）。
 * @returns {HTMLTableRowElement}
 */
function padRow(name) {
  const row = document.createElement("tr"),
    modifier = document.createElement("select"),
    key = document.createElement("select"),
    now = splitBinding(bindings.pad[name] ?? "");
  row.dataset.control = name;
  row.insertCell().textContent = controlLabel(name);
  modifier.className = "modifier";
  modifier.setAttribute("aria-label", tr("一緒に押すキー", "Key pressed together"));
  modifier.append(new Option("", ""), new Option("SHIFT +", "SHIFT"), new Option("CTRL +", "CTRL"));
  key.setAttribute("aria-label", tr("本体のキー", "Machine key"));
  key.append(
    new Option(tr("なし", "None"), ""),
    ...keyGroups().map(([title, names]) => {
      const group = document.createElement("optgroup");
      group.label = title;
      group.append(...names.map(value => new Option(keyLabel(value), value)));
      return group;
    }),
  );
  modifier.value = now.modifier;
  key.value = now.key;
  modifier.disabled = !now.key;
  const change = () => {
    if (!key.value) modifier.value = "";
    modifier.disabled = !key.value;
    if (key.value) bindings.pad[name] = joinBinding(modifier.value, key.value);
    else delete bindings.pad[name];
    save();
  };
  modifier.addEventListener("change", change);
  key.addEventListener("change", change);
  row.insertCell().append(modifier, key);
  return row;
}

/** コントローラーの表を作り直す。つないでいるものにあるボタンだけを出す。 */
function showPadRows() {
  $("padRows").replaceChildren(...controlsOf(connectedPads()[0]).map(padRow));
  markRows();
}

// ---- タブ --------------------------------------------------------------------------------------
/**
 * タブを切り替える。
 * @param {boolean} pad コントローラーのタブか。
 */
function showTab(pad) {
  padTab = pad;
  for (const [id, selected] of [
    ["tabKeys", !pad],
    ["tabPad", pad],
  ]) {
    $(id).classList.toggle("primary", selected);
    $(id).setAttribute("aria-selected", String(selected));
  }
  for (const id of ["panelKeys", "keyTable", "keyDefaults"]) $(id).hidden = pad;
  for (const id of ["panelPad", "padTable"]) $(id).hidden = !pad;
  $("keyTable").parentElement.scrollTop = 0;
  pressedKey = "";
  pressedPad = new Set();
  wait("");
  if (pad) showPadRows();
}

/** 押しているキーやボタンの行に色を付ける。 */
function markRows() {
  for (const row of $("keyRows").rows) row.classList.toggle("pressed", row.dataset.binding === pressedKey);
  for (const row of $("padRows").rows) row.classList.toggle("pressed", pressedPad.has(row.dataset.control));
}

/**
 * 押したキーやボタンの行が見えるところまで動かす。
 * @param {string} rows 表の id。
 * @param {(row: HTMLTableRowElement) => boolean} match その行か。
 */
const reveal = (rows, match) => [...$(rows).rows].find(match)?.scrollIntoView({ block: "nearest" });

// ---- 割り当てる --------------------------------------------------------------------------------
/**
 * 次に押す PC のキーを待つ・やめる。
 * @param {string} binding 割り当て先の本体のキー（"" ならやめる）。
 */
function wait(binding) {
  waiting = binding;
  const label = bindingLabel(binding);
  $("keyMsg").textContent = binding
    ? tr(`本体の「${label}」にする、PC のキーを押してください。`, `Press the PC key for ${label}.`)
    : "";
  document.activeElement?.blur(); // Space や Enter で、このボタンを押したことにしない
  showKeyRows();
}

/**
 * 待っている割り当て先に、押した PC のキーを割り当てる。ほかで使っていれば、そこから移す。
 * @param {string} code 押したキー（KeyboardEvent.code）。
 * @param {string} same 割り当てなしでも押される本体のキー（なければ ""）。
 */
function assign(code, same) {
  const binding = waiting,
    before = bindings.keys[code] || same,
    label = markOf(code),
    to = bindingLabel(binding);
  if (binding === same) delete bindings.keys[code];
  else bindings.keys[code] = binding;
  save();
  wait("");
  $("keyMsg").textContent =
    before && before !== binding
      ? tr(
          `${label} を、「${bindingLabel(before)}」から「${to}」に変えました。`,
          `${label}: ${bindingLabel(before)} → ${to}`,
        )
      : tr(`${label} を「${to}」にしました。`, `${label} → ${to}`);
}

/**
 * PC のキーボードのタブで PC のキーを押したとき：待っていれば割り当て、待っていなければ、どの本体のキーになるかを出す。
 * @param {KeyboardEvent} e 押したキー。
 */
function keyDown(e) {
  if (!$("dlgKeys").open || padTab || !e.code) return;
  const same = characterBinding(e);
  if (waiting) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (["Shift", "Control", "Alt", "Meta"].includes(e.key) || e.repeat) return; // 一緒に押すためのキーは割り当てない
    if (same && !e.shiftKey && !/^(Key|Digit|Numpad|Space)/.test(e.code)) bindings.marks[e.code] = e.key;
    assign(e.code, same);
    return;
  }
  const binding = bindings.keys[e.code] || bindings.keys[e.key] || same;
  if (!binding || e.repeat) return;
  pressedKey = binding;
  $("keyMsg").textContent = `${markOf(e.code)} → ${bindingLabel(binding)}`;
  markRows();
  reveal("keyRows", row => row.dataset.binding === binding);
}

/** PC のキーを離したとき：行の色を消す。 */
function keyUp() {
  if (!pressedKey) return;
  pressedKey = "";
  markRows();
}

// ---- 開く・閉じる ------------------------------------------------------------------------------
/** コントローラーのタブを出している間、毎フレーム呼ぶ：つながっているものを出し、押しているボタンの行に色を付ける。 */
export function updateKeySettings() {
  if (!$("dlgKeys").open || !padTab) return;
  const [pad] = connectedPads(),
    name = pad
      ? tr(`つながっているコントローラー：${pad.id}`, `Connected: ${pad.id}`)
      : tr(
          "コントローラーを使うときは、つないで、どれかのボタンを押してください。",
          "To use a controller, connect it and press any button on it.",
        );
  if ($("padName").textContent !== name) {
    $("padName").textContent = name;
    showPadRows(); // あるボタンが変わる
  }
  const pressed = pad ? pressedControls(pad) : new Set();
  const [added] = [...pressed].filter(control => !pressedPad.has(control));
  if (!added && pressed.size === pressedPad.size) return;
  pressedPad = pressed;
  markRows();
  if (!added) return;
  $("keyMsg").textContent = `${controlLabel(added)} → ${bindingLabel(bindings.pad[added] ?? "")}`;
  reveal("padRows", row => row.dataset.control === added);
}

/** 割り当ての画面を開いていれば、いまの割り当てに合わせる（保存してあったものを読み直したあと）。 */
export function refreshKeySettings() {
  if (!$("dlgKeys").open) return;
  $("padUse").checked = bindings.usePad;
  if (padTab) showPadRows();
  else showKeyRows();
}

/** 割り当ての画面を開く。コントローラーをつないでいれば、そのタブを出す。 */
function openKeySettings() {
  $("padUse").checked = bindings.usePad;
  showTab(connectedPads().length > 0);
  $("dlgKeys").showModal();
  $("dlgKeys").scrollTop = 0;
}

onClick("btnKeys", openKeySettings);

// ほかのタブで割り当てを変えたかもしれない。
window.addEventListener("focus", () => loadBindings().then(refreshKeySettings));
window.addEventListener("keydown", keyDown, true);
window.addEventListener("keyup", keyUp, true);

$("dlgKeys").addEventListener("close", () => {
  waiting = "";
  pressedKey = "";
  pressedPad = new Set();
});

onClick("tabKeys", () => showTab(false));
onClick("tabPad", () => showTab(true));

onClick("keyDefaults", () => {
  bindings.keys = { ...DefaultKeyMap };
  bindings.marks = {};
  save();
  wait("");
});

$("padUse").addEventListener("change", () => {
  bindings.usePad = $("padUse").checked;
  save();
});

for (const [id, preset] of [
  ["padNumeric", PadPresets.numeric],
  ["padCursor", PadPresets.cursor],
])
  onClick(id, () => {
    bindings.pad = { ...preset };
    save();
    showPadRows();
  });

onClick("keysClose", () => $("dlgKeys").close());
