// SPDX-License-Identifier: GPL-2.0-or-later
// オフラインで使う準備（Service Worker の登録）と、新しい版の知らせ。ファイルを残すのは docs/sw.js。
import { $, onClick } from "./dom.js";
import { saveState } from "./saving.js";

/** 待っている新しい版を持つ登録。 */
let registration = null;

/** 新しい版の準備ができて、切り替わるのを待っていれば知らせる。 */
function showUpdate() {
  // controller がないのは、初めて開いたとき（待たずに使われるので、知らせない）
  if (registration.waiting && navigator.serviceWorker.controller) $("update").hidden = false;
}

/**
 * オフラインで使えるようにする。手元で直しながら開くとき（localhost）は、直したファイルがすぐ出るように使わない。
 * @returns {Promise<void>}
 */
export async function startOffline() {
  const worker = navigator.serviceWorker;
  if (!worker || /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;
  worker.ready.then(() => ($("offlineReady").hidden = false));
  // ほかのタブで新しい版に切り替えたら、このタブも古いファイルのままなので、読み直しを勧める
  if (worker.controller) worker.addEventListener("controllerchange", () => ($("update").hidden = false));
  try {
    registration = await worker.register("sw.js");
    showUpdate();
    registration.addEventListener("updatefound", () =>
      registration.installing?.addEventListener("statechange", showUpdate),
    );
  } catch (e) {
    console.warn(e); // オフラインで使えないだけで、エミュレータは動く
  }
}

onClick("updateNow", async () => {
  await saveState();
  const { waiting } = registration;
  if (!waiting) {
    location.reload(); // ほかのタブで、もう切り替えた
    return;
  }
  navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
  waiting.postMessage("activate");
});

onClick("updateLater", () => ($("update").hidden = true));
