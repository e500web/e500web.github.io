// SPDX-License-Identifier: GPL-2.0-or-later
// 全画面のボタンと、スマホのホーム画面に作るアイコン。
import { tr } from "../lang.js";
import { shareUrl } from "../share.js";
import { $, onClick } from "./dom.js";
import { app } from "./machine.js";
import { notify } from "./message.js";
import { params } from "./urlprogram.js";

// ---- 全画面 ------------------------------------------------------------------------------------
// iPhone のブラウザはページを全画面にできないので、ホーム画面にアイコンを作る手順を出す
// （そのアイコンから開いているときと、ほかのできないブラウザでは、ボタンを出さない）。
const homeGuide = /iPhone|iPod/.test(navigator.userAgent) && !document.fullscreenEnabled && !navigator.standalone;
$("btnFull").hidden = !document.fullscreenEnabled && !homeGuide;

onClick("btnFull", async () => {
  $("btnFull").blur();
  if (homeGuide) {
    showHomeGuide();
    return;
  }
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch {
    notify(tr("全画面にできませんでした。", "Could not switch to full screen."), true);
  }
});

/** 全画面のボタンの説明を、いま全画面かに合わせる。 */
export function updateFullButton() {
  $("btnFull").title = document.fullscreenElement
    ? tr("全画面をやめる", "Leave full screen")
    : tr("全画面にする", "Full screen");
}

// 戻るボタンや Esc で全画面を終えたときも、ここで説明を合わせる。
document.addEventListener("fullscreenchange", updateFullButton);

// ---- ホーム画面のアイコン ----------------------------------------------------------------------
/**
 * ホーム画面にアイコンを作る手順を出す。アイコンはいまの URL で始まるので、プログラムが URL に入っているかも知らせる。
 * 入っていなくて、読み込んだプログラムがあれば、その URL で開き直すボタンを出す。
 */
function showHomeGuide() {
  const name = app.lastProgram?.name;
  const inUrl = !!name && app.lastProgram === app.urlProgram;
  $("homeWithProgram").hidden = inUrl || !name;
  if (inUrl)
    $("homeProgram").textContent = tr(
      `アイコンから開くと、${name} で始まります。`,
      `The icon will start with ${name}.`,
    );
  else if (name)
    $("homeProgram").textContent = tr(
      `${name} から始めるアイコンにするには、先に「プログラム付きで開き直す」を押してください。`,
      `To have the icon start with ${name}, press "Reopen with the program" first.`,
    );
  else
    $("homeProgram").textContent = tr(
      "アイコンから開くと、プログラムなしで始まります。",
      "The icon will start without a program.",
    );
  $("dlgHome").showModal();
}

onClick("homeWithProgram", async () => {
  const mode = $("viewMode").value,
    view = ["screen", "game"].includes(mode) ? mode : "";
  location.href = await shareUrl(new URL(".", location.href).href, app.lastProgram, { view });
});

onClick("homeClose", () => $("dlgHome").close());

/**
 * 「ホーム画面に追加」で使う manifest を付ける。プログラム付きの URL なら、アイコンもその URL で始まるようにする。
 * iPhone・iPad では付けない（manifest がなければ、追加したときに開いていた URL で始まるため。
 * 全画面とアイコンの絵と名前は、index.html の apple- の指定で決まる）。
 * @returns {Promise<void>}
 */
async function addManifest() {
  const iPad = /Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1;
  if (iPad || /iPhone|iPod|iPad/.test(navigator.userAgent)) return;
  const link = document.createElement("link");
  link.rel = "manifest";
  link.href = tr("manifest.webmanifest", "manifest_en.webmanifest");
  if (["z", "basic", "bas", "bin", "file"].some(key => params.get(key))) {
    const manifest = await (await fetch(link.href)).json();
    // data: の中では相対の URL を使えないので、どれもこのサイトの URL に直す。
    const here = path => new URL(path, location.href).href;
    manifest.id = manifest.start_url = location.href;
    manifest.scope = here(manifest.scope);
    for (const icon of manifest.icons) icon.src = here(icon.src);
    link.href = "data:application/manifest+json," + encodeURIComponent(JSON.stringify(manifest));
  }
  document.head.append(link);
}

addManifest().catch(() => {}); // 付けられなくても、エミュレータは動く
