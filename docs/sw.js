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
  "e500core.js": "sha256-mRc67lIKUPtJaLowc6u+fPkkg3eQDEj4GVzBKQe6Ts8=",
  "e500core.wasm": "sha256-ZSK3eQgutObWwilKiTbhtpDc0MbnFA6K7nHvjBhd0nw=",
  "index.html": "sha256-msRulDrPFTCIwLy0qpeJLWJrHhyi/shm9vJKHazvljY=",
  "js/afterimage.js": "sha256-CPXBVoutUT6jHrWmVqQm5vBsUOkfyOM269nxwWtW1fs=",
  "js/app.js": "sha256-W0UTzb0oLCOByYMtJIRXZ+zR7G2xS6YfQTXQGwvmuv4=",
  "js/audio-worklet.js": "sha256-CcVlr4YDnJ1S86QmJHoT2+/k3LQP3ljnimTZBEcb4j4=",
  "js/audio.js": "sha256-LvlyeWV76VCT7S8f1Gv5PxWz4uRVWKz/26E8NC8+mCw=",
  "js/basicram.js": "sha256-0ut16wjpAtJunRZ9CeMlymIT3iSqGjcLTQVR+pTCDo8=",
  "js/basicsource.js": "sha256-T/pkKoZ7cvw7UpOpMlBv4qkoKE9uoVJ0w1nS9/nEo5M=",
  "js/basictext.js": "sha256-YF4CIqiPfANg7/LyRvsE661pbzihuMnUMJlJ6A2qWjM=",
  "js/bin.js": "sha256-6xRH1CwKBbPvm9Ds+bZRgu9jzMNmZEENs+pWzM6Um58=",
  "js/bindings.js": "sha256-mVubd50+8c9OYXKZK+QMioyzP/KR6oaOvjAz8pgN8N4=",
  "js/builtin/basic.js": "sha256-FF+LFH4a7fe26QImJIP8bE3FSYdDWxglnD/qJFcZmRo=",
  "js/builtin/blocks.js": "sha256-qb8khYp615ewZfOhK68Kdz8yrwGqMQPvSrxkfC/Rmqk=",
  "js/builtin/bytes.js": "sha256-A+cz9C4Bhq8cl9qJKF58dbGJbFY+9ZRs7dhTk4vY67E=",
  "js/builtin/calc.js": "sha256-q5nUOXh0kNknwhmDSar8zsetfpBYRBqcyqESTV4DeBg=",
  "js/builtin/console.js": "sha256-9N1fSCk9rX3CgzyqYLATENkExhTUxlriPULVfXvvIPk=",
  "js/builtin/cpu.js": "sha256-nTMeHy7gozP4ZYBMsMJA7whXBE2XrwgR+cEMJCfSlRQ=",
  "js/builtin/drawing.js": "sha256-iu2zHUQK/QxGYRc8OsxYJKhfxxx7mGqOxZexw+D4YbU=",
  "js/builtin/editor.js": "sha256-X1dJG7yTGjISh5sgy3YWw7EM2kGIFZ6DVlEelVS1U0s=",
  "js/builtin/errors.js": "sha256-qaMUJ3MsAEwUqmjI7eX/PdyTAOCzktYE4J39B3aLmmo=",
  "js/builtin/expr.js": "sha256-FykgrLDWt1yG5lCvbovkWRDUUOhtumYy890J14yNgIA=",
  "js/builtin/fcs.js": "sha256-3RrsPm3m9tGXdkY1roVVJJTOwMhzH2aYGBnmFPyB8IE=",
  "js/builtin/files.js": "sha256-/4Ea/f/FE5pxO25jmyNg4HFXd0k5S/B91GZeNxhHcuA=",
  "js/builtin/filestatements.js": "sha256-gIMf1GtVRs90snLZ+8n2ZvXt+BA5xWZ+WMPScb/DiBc=",
  "js/builtin/image.js": "sha256-2HURhJrJq/pHDBWHQESv3gjhEmcjcXcAQ5I1UgL5aV8=",
  "js/builtin/iocs.js": "sha256-gHMbhLmwoBGGscl1Ke7DZ+C47TFAmChoeZD6T/roagE=",
  "js/builtin/keys.js": "sha256-KWP0sGU/k9nYo3GGYUrMfzsKCvdGQ37n5u0JLHdyOOc=",
  "js/builtin/listview.js": "sha256-+plGLJbl8AdRCSY91JktHHEuxp3WI4xGNW4ulfUXDkA=",
  "js/builtin/machine.js": "sha256-m57/esnwdFzbYVIAg/3f4dG6D6FjITAcr7RELAiOMDg=",
  "js/builtin/math.js": "sha256-fgAe+CoZLt/sNLhrnD0sBMNieU+sjmyXf8a+ojOixS0=",
  "js/builtin/num.js": "sha256-Vvb5dtsxNOykW/i6pePo6/t+Ax/ZXRHfebNHLDhpK24=",
  "js/builtin/print.js": "sha256-ZONu3PyE3k8fGda5eQ+7zBZo8Yh6C5i5lPeTjkdkIcg=",
  "js/builtin/program.js": "sha256-wpDgv8pDoOlmvcCQj/CtU6qJMbQWBeJlk1fgbSs6zxg=",
  "js/builtin/screen.js": "sha256-ybssREf4l7icGZIL6mqnvObwZtNf6dnliCn41wkJTCU=",
  "js/builtin/statements.js": "sha256-W7r5Uw3RbVkL8fqDRR7f7oEXvRFlwLaCz2hERc5f0e4=",
  "js/builtin/system.js": "sha256-jYbXhe1+JcEVvp+dGmVqhoVlxMOkpaB6H2zPD+LzFvA=",
  "js/builtin/tables.js": "sha256-kEMuhklTAwxTMcK5yCPqz0ya67QZVrePH4IiB1AeFNU=",
  "js/builtin/tokenizer.js": "sha256-zqNHZsl/G0QLQKQJqxqs2VWAqRBAZUtBtzgBqYUJYBE=",
  "js/builtin/vars.js": "sha256-/4V/WL1xhF2ssa2uHBGXbNPkeW8DW/AHiDCKn0zTHZY=",
  "js/casedraw.js": "sha256-OhGNkOXMI6ydC4Y6oD4dsLbMor4vzFmDkLzhs4K77v4=",
  "js/core.js": "sha256-lWavMJwrkTC921GScV+FVisgZHd2F9yys+MmggBhkXo=",
  "js/disk.js": "sha256-ojH3yVmZ8Urrl1noU/QIx5PknECGxmGPj2CdZ66Hg8o=",
  "js/gamepad.js": "sha256-PGKgP6/imnzx6Crd3LAx/9sWHqFuf5WlOZ283inuvUw=",
  "js/keyboard.js": "sha256-f6i30CqxLdUCKEidP+8bgq6VkYAEDD9ltB6D8k/qFUY=",
  "js/lang.js": "sha256-D3buM4EAibr+AtULCTDucPS2L9PSrxlw2qDSX9UGuTM=",
  "js/layout.js": "sha256-6B5/s91ddtjcsV+Dh8isJeHgdYF0QDH7ptCOdnMOZfM=",
  "js/lcd.js": "sha256-0Sm2YgwG18t/HN96ZTQIw5csSdhAq3NCWricfEkOyAE=",
  "js/loader.js": "sha256-HrligcCrASgvgi8E8qLuEk0C9O7A+sWf4bhHK11vMyI=",
  "js/qr.js": "sha256-cofOLPPDGqkyFekQqBbzImpwIYG/ybVtDKn0wwXreF8=",
  "js/recorder.js": "sha256-hX9UnzoQ7SY97YvptGicZBa4rngJ7udNwrKv1gCwn4k=",
  "js/screen.js": "sha256-GusmppManJVrzSkPW9vhU9H4M1ZqBQm3F9NDlepDGQk=",
  "js/share.js": "sha256-INweDnzkcmCm0DcAofoRSvvBBiAAYTZ6uhGDGPgmVKw=",
  "js/store.js": "sha256-CBEAGS/mjx4iSl4/gMCPsrXIcqAPYt1uZVtg4ZUJtXA=",
  "js/ui/controls.js": "sha256-nUPnBALfNLTDhccywBG3Hz9D0DlXGDxxvceu4CDmDGI=",
  "js/ui/diskwindow.js": "sha256-5+IfoFrUuCJ3jlqqWiumcfZAChUxAdKosgODk8BzFVg=",
  "js/ui/dom.js": "sha256-Tz0xDX/r26FPv2IUzpWBMYsuTZrt8rx5io8IEovuAbI=",
  "js/ui/fields.js": "sha256-qje4hGM3MSEqA4Q/Fxj1jo/89yDrPmxRofXJqzGCk0Q=",
  "js/ui/helpwindow.js": "sha256-HU+UmxnswQuffkwda9yaZygMF0Bd/AyY+q2REAEEL4E=",
  "js/ui/homescreen.js": "sha256-Z3M9O0fUvJKlCDWeqlycrxDbDR/1gKnJAa29BV1S/rI=",
  "js/ui/keysettings.js": "sha256-Rk4d5YoKFwv5t0eO0OQzbeAORxqjJa6pDKSHjNAmbUI=",
  "js/ui/loadwindow.js": "sha256-frsJEUwxsAil+0b6MGiCIf0aUkU+tL1i6rwm0QhnWpk=",
  "js/ui/machine.js": "sha256-9kYU3kfsdfa84psh0AcCY2sytWcefq9hQXaUXkjOlGA=",
  "js/ui/mainloop.js": "sha256-2NC4b3RZXSnZ+cjUiYGLvjpRK8zxGfUdP4wEODDyLjc=",
  "js/ui/message.js": "sha256-UWUdU69x+p7N9HM0T5uyXCSSMeEee+8VCflnGi/7ZMQ=",
  "js/ui/offline.js": "sha256-9/kRQfYW9A9b5eRkAbC4ESy+WKqX7GjTHxh7kms2GkM=",
  "js/ui/programs.js": "sha256-nvOZtug5XdLgxwrA/pIz/GXbuxXFqjoriYVpr8wUzOI=",
  "js/ui/recordwindow.js": "sha256-4pL+AEBADTdYSxfwvhNry3idCI9VsR5R7wOVnXnlObk=",
  "js/ui/romwindow.js": "sha256-fPWsNaRbmUUEoeNEYxI63lq7sxOdD/gK51AydnIa5oM=",
  "js/ui/savewindow.js": "sha256-tDpWSEfTFZVsDNTeouhB6YmeTsK/CYxt+I8Sn8FEcSw=",
  "js/ui/saving.js": "sha256-aYB+hNoP5Y61YKy5YJc1iWRsVrq9zyV/9pwF97Rt/vc=",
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
const Version = "61b9e7d0282a";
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
