// オフラインで使うファイルの一覧（docs/sw.js の Files と Version）を作り直す。docs/ の中を変えたら実行する：
//   node tools/offline.mjs
// tests/files.test.mjs も、この一覧が合っているかを確かめるのに使う。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** sw.js の中の、書き換える所の初めと終わり。 */
const Begin = "// ---- ここから（tools/offline.mjs が書く） ----\n",
  End = "// ---- ここまで ----\n";

/** 入れないファイル：Service Worker 自身と、ページの中では使わないアイコン。 */
const skipped = name => name === "sw.js" || name === ".nojekyll" || /\.(?:png|ico)$/.test(name);

/**
 * git が無視するファイル（.gitignore）を除くための、公開されうるファイルの名前。git の外なら null（全部入れる）。
 * @param {string} docs docs/ のパス。
 * @returns {Set<string> | null}
 */
function published(docs) {
  try {
    const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: docs,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return new Set(out.split("\0").filter(Boolean));
  } catch {
    return null;
  }
}

const digest = (bytes, encoding) => createHash("sha256").update(bytes).digest(encoding);

/**
 * 一覧を新しくした sw.js の中身を作る（ファイルには書かない）。
 * @param {string} docs docs/ のパス。
 * @returns {string}
 */
export function offlineWorker(docs) {
  const shown = published(docs),
    names = readdirSync(docs, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry =>
        join(entry.parentPath ?? entry.path, entry.name)
          .slice(resolve(docs).length + 1)
          .replaceAll("\\", "/"),
      )
      .filter(name => !skipped(name) && (!shown || shown.has(name)))
      .sort();
  const lines = names.map(name => {
    let bytes = readFileSync(join(docs, name));
    // 公開されるのは、改行を LF にした中身（.gitattributes）。
    if (/\.(?:js|css|html|webmanifest)$/.test(name)) bytes = bytes.toString("utf8").replaceAll("\r\n", "\n");
    return `  "${name}": "sha256-${digest(bytes, "base64")}",\n`;
  });
  const list = `const Files = {\n${lines.join("")}};\nconst Version = "${digest(lines.join(""), "hex").slice(0, 12)}";\n`;
  const text = readFileSync(join(docs, "sw.js"), "utf8").replaceAll("\r\n", "\n"),
    begin = text.indexOf(Begin) + Begin.length,
    end = text.indexOf(End);
  if (begin < Begin.length || end < begin) throw new Error("sw.js に、一覧を書く所の印がありません。");
  return text.slice(0, begin) + list + text.slice(end);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const docs = resolve(process.argv[2] ?? fileURLToPath(new URL("../docs/", import.meta.url))),
    worker = offlineWorker(docs);
  writeFileSync(join(docs, "sw.js"), worker);
  console.log(worker.match(/const Version = .*/)[0], `(${worker.match(/"sha256-/g).length} files)`);
}
