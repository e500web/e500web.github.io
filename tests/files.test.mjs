// docs/js のファイルのつながりを確かめる：app.js からたどれないファイルがないこと、import が輪になっていないこと、
// js/ のファイルが ui/ のファイルを使っていないこと（app.js のほか）、index.html の modulepreload の一覧が、
// 読み込むファイルとちょうど同じこと、オフラインで使うファイルの一覧（sw.js）が、いまの中身と合っていること。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { offlineWorker } from "../tools/offline.mjs";

const docs = fileURLToPath(new URL("../docs/", import.meta.url));

/**
 * ファイルが import しているファイル（docs からの相対パス）。
 * @param {string} file docs からの相対パス。
 * @returns {string[]}
 */
function importsOf(file) {
  const text = readFileSync(join(docs, file), "utf8");
  return [...text.matchAll(/^(?:import|\}) .*?"(\.[^"]+)";$|^import "(\.[^"]+)";$/gm)].map(m =>
    posix.join(dirname(file), m[1] ?? m[2]),
  );
}

const reached = new Set();

/**
 * import を最後までたどり、読み込むファイルを reached に入れる。輪になっていたら例外にする。
 * @param {string} file docs からの相対パス。
 * @param {string[]} path ここまでにたどったファイル。
 */
function follow(file, path = []) {
  assert(!path.includes(file), `import が輪になっています: ${[...path, file].join(" → ")}`);
  if (reached.has(file)) return;
  const outsideUi = file !== "js/app.js" && !file.startsWith("js/ui/");
  for (const next of importsOf(file)) {
    assert(!outsideUi || !next.startsWith("js/ui/"), `${file} が ${next} を使っています`);
    follow(next, [...path, file]);
  }
  reached.add(file);
}
follow("js/app.js");

const separate = ["js/audio-worklet.js"]; // audio.js が、音のスレッドに読み込ませる
const files = readdirSync(join(docs, "js"), { recursive: true })
  .map(name => "js/" + name.replaceAll("\\", "/"))
  .filter(name => name.endsWith(".js"));
const unused = files.filter(name => !reached.has(name) && !separate.includes(name));
assert.deepEqual(unused, [], "どこからも使っていないファイル");

const html = readFileSync(join(docs, "index.html"), "utf8");
const listed = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map(m => m[1]);
const wanted = [...reached].filter(name => name !== "js/app.js");
assert.deepEqual(listed.toSorted(), wanted.toSorted(), "index.html の modulepreload の一覧");

const inline = [...html.matchAll(/<script>([^]*?)<\/script>/g)].map(
  m => `'sha256-${createHash("sha256").update(m[1].replaceAll("\r\n", "\n")).digest("base64")}'`,
);
assert.deepEqual(html.match(/'sha256-[^']+'/g), inline, "index.html の CSP にある、<script> の中身の値");
assert(!/\s(?:style|on[a-z]+)="/.test(html), "index.html の style= と on…= は、CSP で止められる");

const worker = readFileSync(join(docs, "sw.js"), "utf8").replaceAll("\r\n", "\n");
assert(worker === offlineWorker(docs), "docs/sw.js の一覧が古い：node tools/offline.mjs を実行する");
console.log(`files ok (${reached.size} modules)`);
