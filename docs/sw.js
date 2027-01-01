// SPDX-License-Identifier: GPL-2.0-or-later
// オフラインでも動くように、このサイトのファイルをブラウザに残す Service Worker。
//
// 一覧のファイルをすべて、中身が sha256 の値と合うことを確かめてから残す。1 つでも合わなければ（公開の途中など）、
// この版は使わず、次に開いたときにやり直す。だから、新しいファイルと古いファイルが混ざることはない。
// 残したあとは、つながっていても残したファイルで開く。新しい版は、開いているページがすべて閉じられるか、
// ページの「更新」を押すまで待つ（js/ui/offline.js）。

// ---- ここから（tools/offline.mjs が書く） ----
const Files = {
  "css/style.css": "sha256-BQ4YpIymMmWebMydlHlxEV9jlUMK1SN631yJ3TAnxBI=",
  "e500core.js": "sha256-RkGHxDBVA3YHdWKMD/QxApTBY4U0cxleCprRsuK8cAo=",
  "e500core.wasm": "sha256-riDE5NrYsOy3h6mukbJoeTbiGK66socXOQWyR9GKYBk=",
  "index.html": "sha256-R0/hIleSKu6HOaPi57kLvyEw5GRG5LT+rd2WhflT2As=",
  "js/afterimage.js": "sha256-CPXBVoutUT6jHrWmVqQm5vBsUOkfyOM269nxwWtW1fs=",
  "js/app.js": "sha256-W0UTzb0oLCOByYMtJIRXZ+zR7G2xS6YfQTXQGwvmuv4=",
  "js/audio-worklet.js": "sha256-CcVlr4YDnJ1S86QmJHoT2+/k3LQP3ljnimTZBEcb4j4=",
  "js/audio.js": "sha256-LvlyeWV76VCT7S8f1Gv5PxWz4uRVWKz/26E8NC8+mCw=",
  "js/basicram.js": "sha256-0ut16wjpAtJunRZ9CeMlymIT3iSqGjcLTQVR+pTCDo8=",
  "js/basicsource.js": "sha256-T/pkKoZ7cvw7UpOpMlBv4qkoKE9uoVJ0w1nS9/nEo5M=",
  "js/basictext.js": "sha256-YF4CIqiPfANg7/LyRvsE661pbzihuMnUMJlJ6A2qWjM=",
  "js/bin.js": "sha256-2VxhwNumNvVghGt+KKs2iqXsIXLof6BKFH4QYldDTk4=",
  "js/bindings.js": "sha256-mVubd50+8c9OYXKZK+QMioyzP/KR6oaOvjAz8pgN8N4=",
  "js/builtin/basic.js": "sha256-QDRnCKCIx9iUmZOD1XJiMPi5CuOjTgjuhAV89k2FtN8=",
  "js/builtin/blocks.js": "sha256-2Y6KvCu30qcPJLBSshIgGLqqK9i7WAiuDJx5h2B4V5o=",
  "js/builtin/bytes.js": "sha256-wkHqnGByOI1JvUC+lQ3iHX4ytHMA0xj8I4+AW9H+MGg=",
  "js/builtin/calc.js": "sha256-q5nUOXh0kNknwhmDSar8zsetfpBYRBqcyqESTV4DeBg=",
  "js/builtin/console.js": "sha256-OirK4QNJ1/QfLacHo9G3wJIOZoc9iQdaSixmfl/D6hM=",
  "js/builtin/cpu.js": "sha256-nTMeHy7gozP4ZYBMsMJA7whXBE2XrwgR+cEMJCfSlRQ=",
  "js/builtin/drawing.js": "sha256-wtJ9GR5Gxn8cYVGBqoPDu83XR9Ce0q8Yx9Av74LKlpM=",
  "js/builtin/editor.js": "sha256-Y59MgdlmE6195LLtNyoh+AIkg1y50J8+Tu3s0iN1EmE=",
  "js/builtin/errors.js": "sha256-qaMUJ3MsAEwUqmjI7eX/PdyTAOCzktYE4J39B3aLmmo=",
  "js/builtin/expr.js": "sha256-ZcjabOvxJ10lqPtvqlzPs0Pw5ETNb7sfATxsjJQuQdk=",
  "js/builtin/fcs.js": "sha256-iBX2EOyVlPJP6zkLMAA017w7razeyG2tZQ5IiWanQpg=",
  "js/builtin/files.js": "sha256-rT6YIH3WRHGzZtYjQFB+7M9EywtJqB2u9nN9PVf+sfI=",
  "js/builtin/filestatements.js": "sha256-5ykt4hKLGyVFewgJzC+16z642PEKNxdqm4s9rKLdjw4=",
  "js/builtin/image.js": "sha256-Xs6IdZd6LswO+TP2+pp5lJcgIybwCQiYnKpRFlTm37Q=",
  "js/builtin/iocs.js": "sha256-60JuNyE7g6qL7HsGhdw2ck6hzFI7V5g0EXFBtOWyod4=",
  "js/builtin/keys.js": "sha256-zRBA2yVOsXL/vfFufzJY6EM0oy82fCYlKBHVZ46tH6I=",
  "js/builtin/listview.js": "sha256-NvxkwYy1hVMxCSmdG95bG7p1DBpjIYyRF6AbiBX5Mjs=",
  "js/builtin/machine.js": "sha256-MB1hAxiBcSVOtEgs3IsX+3pyV968Qd5TNvkH9bEGe9Q=",
  "js/builtin/math.js": "sha256-9Nt+EjNpCExH6Ez4i7yxQRJ4HNYk2KjFgDfeCJFMmN4=",
  "js/builtin/num.js": "sha256-o1Kp4sfAmQFvW0yN+fNUbZyCTSDXufy1J58ruNtPwEc=",
  "js/builtin/print.js": "sha256-ZONu3PyE3k8fGda5eQ+7zBZo8Yh6C5i5lPeTjkdkIcg=",
  "js/builtin/program.js": "sha256-2iUX+guic6+mjr1zB7Xelz3tCVaWPBvIxgWm1wUR1vA=",
  "js/builtin/screen.js": "sha256-UlwY/+qwcmXnDG9pQJkygh9wudza/SkvjJGjZMkVoKM=",
  "js/builtin/statements.js": "sha256-5KewV1s2rjpWnxr1XAwwOzZMaXJPvcz06RRZ4npwscM=",
  "js/builtin/system.js": "sha256-luIFVdD/IUzF6pi4r2Uv2wFX296oJjVX8wixDjgnG6w=",
  "js/builtin/tables.js": "sha256-kEMuhklTAwxTMcK5yCPqz0ya67QZVrePH4IiB1AeFNU=",
  "js/builtin/tokenizer.js": "sha256-I/+PB/NIV3LeiSgNylGwMz7L4VH6q9pCLd77fS0x/Hk=",
  "js/builtin/vars.js": "sha256-TvcQJDjrnq6mdh64llCAZbL3JVvpllWAYG4WnNsK8r8=",
  "js/casedraw.js": "sha256-OhGNkOXMI6ydC4Y6oD4dsLbMor4vzFmDkLzhs4K77v4=",
  "js/core.js": "sha256-UejEiBFJDCLVF6bTA6paRI21YAumZYPLcVh6vxwaEjY=",
  "js/disk.js": "sha256-uYR4yOynBdovxu9+HKt2c2oJRh9B/a3DX7sn2iV7fjA=",
  "js/gamepad.js": "sha256-PGKgP6/imnzx6Crd3LAx/9sWHqFuf5WlOZ283inuvUw=",
  "js/keyboard.js": "sha256-FUshXQBhxX3c5MxIGSJI0hDsuDsIbgllR5jgq4wbyxY=",
  "js/lang.js": "sha256-D3buM4EAibr+AtULCTDucPS2L9PSrxlw2qDSX9UGuTM=",
  "js/layout.js": "sha256-p0k5gguhljgvMW3XdbNVW1v6VtoZQ2mFNEXXpLjlIbk=",
  "js/lcd.js": "sha256-0Sm2YgwG18t/HN96ZTQIw5csSdhAq3NCWricfEkOyAE=",
  "js/loader.js": "sha256-12ys96BwrCQN4DsyOmZOz98YnUnjs1QrD289D/9BSsc=",
  "js/package.js": "sha256-IbjbE1/hx/VWQ4k3VHtAZ9r4/rvw6SrNxgZWmWgaixU=",
  "js/qr.js": "sha256-cofOLPPDGqkyFekQqBbzImpwIYG/ybVtDKn0wwXreF8=",
  "js/recorder.js": "sha256-hX9UnzoQ7SY97YvptGicZBa4rngJ7udNwrKv1gCwn4k=",
  "js/screen.js": "sha256-0OqjopazUsK5V0skLqyiPjnJNpMzC8B5Wioh6Q092xw=",
  "js/share.js": "sha256-INweDnzkcmCm0DcAofoRSvvBBiAAYTZ6uhGDGPgmVKw=",
  "js/store.js": "sha256-Q5SR/ZJU+RVwZSR9HDaqcDjrIvXIao7jG0csYK5aJPI=",
  "js/ui/controls.js": "sha256-DppdW/7hjnrGH2QrLqdAAEkS6r9kKkGG/4vynazXDPo=",
  "js/ui/diskwindow.js": "sha256-5+IfoFrUuCJ3jlqqWiumcfZAChUxAdKosgODk8BzFVg=",
  "js/ui/dom.js": "sha256-Tz0xDX/r26FPv2IUzpWBMYsuTZrt8rx5io8IEovuAbI=",
  "js/ui/fields.js": "sha256-qje4hGM3MSEqA4Q/Fxj1jo/89yDrPmxRofXJqzGCk0Q=",
  "js/ui/helpwindow.js": "sha256-HU+UmxnswQuffkwda9yaZygMF0Bd/AyY+q2REAEEL4E=",
  "js/ui/homescreen.js": "sha256-Z3M9O0fUvJKlCDWeqlycrxDbDR/1gKnJAa29BV1S/rI=",
  "js/ui/keysettings.js": "sha256-Rk4d5YoKFwv5t0eO0OQzbeAORxqjJa6pDKSHjNAmbUI=",
  "js/ui/loadwindow.js": "sha256-5gHncV4ZwTyQll/258KIHxEWM5QUmuOGmu9GqKnLJhw=",
  "js/ui/machine.js": "sha256-9kYU3kfsdfa84psh0AcCY2sytWcefq9hQXaUXkjOlGA=",
  "js/ui/mainloop.js": "sha256-NlCbABsOQYc3HGWVaA8GytDfi065lRaQ3xj9crHYReo=",
  "js/ui/message.js": "sha256-UWUdU69x+p7N9HM0T5uyXCSSMeEee+8VCflnGi/7ZMQ=",
  "js/ui/offline.js": "sha256-DXAtsrh1HptX/OTpa9nf3DQVW2rrz4ALjVq/VEuNIhk=",
  "js/ui/programs.js": "sha256-nvOZtug5XdLgxwrA/pIz/GXbuxXFqjoriYVpr8wUzOI=",
  "js/ui/recordwindow.js": "sha256-4pL+AEBADTdYSxfwvhNry3idCI9VsR5R7wOVnXnlObk=",
  "js/ui/romwindow.js": "sha256-0zfpqWVkDKwql8no7vo2gucxfICWKxkiQb9CrtwH40E=",
  "js/ui/savewindow.js": "sha256-tDpWSEfTFZVsDNTeouhB6YmeTsK/CYxt+I8Sn8FEcSw=",
  "js/ui/saving.js": "sha256-DUqu5sPz9vM/E1VWC6ple3hX9qneguMT8VJGN4Q3nnU=",
  "js/ui/sharewindow.js": "sha256-pTrKyx3eV64FY1wp3U9vKK/u9EGhUvZumaCw3RRGNyA=",
  "js/ui/toolbar.js": "sha256-fogynOBpUPw0+kwcoAdX6Kt9Ez4pprPB5ztEpT6plmM=",
  "js/ui/touchpad.js": "sha256-loyqgoDd56ZUZWaEnb7N0w+DIzM22cU/F4CmTdeusoE=",
  "js/ui/urlprogram.js": "sha256-KHdGGa+2pegLjkSysnM1j1tIKPAv0d20OAsYRaHO/pE=",
  "js/ui/view.js": "sha256-4V9Fk7cW6vc3zAxADRfINkZrREV4z7QW0rZrf7SozTU=",
  "js/ui/volume.js": "sha256-p79cLj+Cy4ocfnnBpnNBQiMRzykcJhgdhCMx0itNE80=",
  "js/ui/xwindow.js": "sha256-zexRvJ3pPJ7CvZYi3pGzy8cmLw/OD/PGOnWEeofzcdA=",
  "manifest.webmanifest": "sha256-iSwC/koQ8pgTNpog6QdLqFN04EkieIjxzI9MsqC2Y38=",
  "manifest_en.webmanifest": "sha256-7Odk1VU5fOUDZewLn8nDyQWFU21ulopvKBMOflWJiYg=",
  "samples/HELLO.BAS": "sha256-gwgKiJTj96JLp5lyqq386rML/XOJM7hqAsidPlr0+Cs=",
};
const Version = "4cbb297b1154";
// ---- ここまで ----

/** この版のファイルを入れる所。同じサイト（origin）にほかのページがあっても混ざらないように、場所も名前に入れる。 */
const Prefix = `pokecome500 ${self.registration.scope} `,
  CacheName = Prefix + Version;

/**
 * 一覧のファイルを 1 つ読み、中身を確かめる。ブラウザが覚えているものは、変わっていないとサーバーが答えたときだけ使う。
 * それでも中身が合わなければ（古いものを覚えていた）、覚えているものを使わずに読み直す。
 * @param {string} name ファイルの名前。
 * @returns {Promise<Response>} 中身が合わなければ reject する。
 */
function load(name) {
  const ask = cache => fetch(name, { cache, integrity: Files[name] });
  return ask("no-cache").catch(() => ask("reload"));
}

self.addEventListener("install", e => {
  const keep = async () => {
    const names = Object.keys(Files),
      files = await Promise.all(names.map(load)), // すべてそろってから入れる
      cache = await caches.open(CacheName);
    await Promise.all(names.map((name, i) => cache.put(name, files[i])));
  };
  e.waitUntil(keep());
});

self.addEventListener("activate", e => {
  const tidy = async () => {
    for (const name of await caches.keys())
      if (name.startsWith(Prefix) && name !== CacheName) await caches.delete(name);
    await self.clients.claim(); // 初めて開いたページも、次に開くのを待たずに受け持つ
  };
  e.waitUntil(tidy());
});

self.addEventListener("message", e => {
  if (e.data === "activate") self.skipWaiting();
});

self.addEventListener("fetch", e => {
  const { scope } = self.registration,
    url = e.request.url.replace(/[?#].*/, "");
  if (e.request.method !== "GET" || !url.startsWith(scope)) return; // ほかのサイトのプログラムなどは、そのまま通す
  const name = url.slice(scope.length) || "index.html";
  if (!Object.hasOwn(Files, name)) return;
  const answer = async () => {
    const cache = await caches.open(CacheName);
    return (await cache.match(name, { ignoreVary: true })) ?? fetch(e.request); // ブラウザが消していたら、読みに行く
  };
  e.respondWith(answer());
});
