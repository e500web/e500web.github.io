"""オフラインの動き（docs/sw.js と js/ui/offline.js）を Chrome で確かめる。リポジトリの一番上のフォルダで実行する：

    uv run --no-project --with playwright python tests/offline_test.py

docs/ の写しを手元のサーバーで配り、サーバーを止めてオフラインにする。外へは何も送らない。
"""

import os
import shutil
import subprocess
import tempfile
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import Error, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
HOST = "e500.test"  # 手元（localhost）では Service Worker を使わないので、別の名前で開く
GAME = b'10 PRINT "OK"\r\n20 GOTO 20\r\n'


class Server:
    """folder を配るサーバー。ファイルは GitHub Pages と同じに、ブラウザに 10 分覚えさせる。"""

    def __init__(self, folder, port=0):
        self.folder, self.port = folder, port
        self.start()

    def start(self):
        outer = self

        class Handler(SimpleHTTPRequestHandler):
            def __init__(self, *args):
                super().__init__(*args, directory=str(outer.folder))

            def end_headers(self):
                self.send_header("Cache-Control", "max-age=600")
                self.send_header("Access-Control-Allow-Origin", "*")
                super().end_headers()

            def log_message(self, *_):
                pass

        Handler.extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".wasm": "application/wasm"}
        self.http = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        self.port = self.http.server_address[1]
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def stop(self):
        self.http.shutdown()
        self.http.server_close()


def publish(docs, change=None, stale=False):
    """docs の写しを直して、一覧を作り直す。stale なら、一覧だけ新しく、ファイルの 1 つを古いままにする。"""
    style = docs / "css" / "style.css"
    before = style.read_bytes()
    if change:
        style.write_bytes(before + f"\n/* {change} */\n:root {{ --version: {change}; }}\n".encode())
    subprocess.run(["node", str(ROOT / "tools" / "offline.mjs"), str(docs)], check=True, stdout=subprocess.DEVNULL)
    if stale:
        style.write_bytes(before)
    os.utime(style, (1e9, 1e9))  # サーバーが、変わっていても「変わっていない」と答えるようにする（いちばん悪い場合）


def check(ok, text):
    print("ok  " if ok else "NG  ", text, flush=True)
    assert ok, text


def until(page, expression, seconds=20):
    """JavaScript の式が真になるまで待つ（wait_for_function は、ページの CSP で止められる）。"""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            if page.evaluate(expression):
                return
        except Error:
            pass  # 開き直している間
        time.sleep(0.05)
    raise AssertionError(f"{seconds} 秒待っても真にならない：{expression}")


STARTED = "window.e500?.core?.cycles > 0"
VERSION = "getComputedStyle(document.documentElement).getPropertyValue('--version').trim()"
STATUS = "document.querySelector('#status').textContent"
NOTICE = "!document.querySelector('#update').hidden"


def main(folder, play):
    docs, games = folder / "docs", folder / "games"
    shutil.copytree(ROOT / "docs", docs)
    games.mkdir()
    (games / "GAME.BAS").write_bytes(GAME)
    publish(docs)
    site, other = Server(docs), Server(games)
    base = f"http://{HOST}:{site.port}/"
    game = f"{base}?bas=http://{HOST}:{other.port}/GAME.BAS"
    context = play.chromium.launch_persistent_context(
        str(folder / "profile"),
        channel="chrome",
        headless=True,
        locale="ja-JP",
        args=[
            f"--host-resolver-rules=MAP {HOST} 127.0.0.1",
            f"--unsafely-treat-insecure-origin-as-secure=http://{HOST}:{site.port}",
        ],
    )
    errors = []

    def new_page():
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        return page

    def open_page(page, url):
        page.goto(url)
        until(page, STARTED)

    page = new_page()

    # 初めて開く
    open_page(page, base)
    until(page, "!document.querySelector('#offlineReady').hidden && !!navigator.serviceWorker.controller")
    check(not page.evaluate(NOTICE), "初めて開いたときは、新しい版の知らせを出さない")
    open_page(page, game)
    until(page, "caches.open('pokecome500 programs').then(c => c.keys()).then(k => k.length === 1)")

    # オフライン
    site.stop()
    other.stop()
    context.new_cdp_session(page).send("Network.clearBrowserCache")  # ふつうのキャッシュから読めても、通らないように
    open_page(page, base)
    check(True, "オフラインで起動する")
    page.mouse.click(5, 300)
    until(page, "e500.sound.running")
    check(page.evaluate("!!e500.sound.node"), "オフラインで、音のスレッドを読み込める")
    open_page(page, base + "?bas=samples/HELLO.BAS")
    until(page, "e500.runner.busy")
    check(True, "オフラインで、このサイトの中のプログラムを読む")
    open_page(page, game)
    until(page, "e500.runner.busy")
    check(True, "オフラインで、前に読み込んだほかのサイトのプログラムを使う")
    open_page(page, game.replace("GAME.BAS", "NONE.BAS"))
    until(page, f"{STATUS}.includes('読み込めません')")
    check(not page.evaluate("e500.runner.busy"), "オフラインで、控えのないプログラムは、読めないと知らせる")

    # 新しい版
    publish(docs, change="2")
    site.start()
    open_page(page, base)
    until(page, NOTICE)
    check(page.evaluate(VERSION) == "", "新しい版は、知らせるだけで、勝手には切り替えない")
    second = new_page()
    open_page(second, base)
    page.bring_to_front()
    page.click("#updateNow")
    until(page, f"{VERSION} === '2' && {STARTED}")
    check(True, "「更新」で、新しい版に切り替わる")
    check(second.evaluate(VERSION) == "", "ほかのタブは、開き直すまでそのまま")
    second.close()

    # 公開の途中：一覧は新しいのに、ファイルの 1 つが古い
    publish(docs, change="3", stale=True)
    asked = page.evaluate(
        """async () => {
          const r = await navigator.serviceWorker.getRegistration();
          const ended = new Promise(done => r.addEventListener("updatefound", () => {
            const worker = r.installing;
            worker.addEventListener("statechange", () => done(worker.state));
          }));
          await r.update().catch(() => {});
          return ended;
        }"""
    )
    check(asked == "redundant", "そろっていない版は使わない")
    open_page(page, base)
    check(page.evaluate(VERSION) == "2", "そろっていない版を受け取ったあとも、前の版で動く")
    publish(docs, change="3")
    open_page(page, base)
    until(page, NOTICE)
    page.click("#updateLater")
    check(not page.evaluate(NOTICE), "「あとで」で知らせが消える")
    page.goto("about:blank")  # このサイトのページを、すべて閉じる
    until(page, "new Promise(done => setTimeout(() => done(true), 1000))")
    open_page(page, base)
    check(page.evaluate(VERSION) == "3", "すべて閉じて開き直すと、新しい版になる")
    kept = page.evaluate("caches.keys().then(names => names.filter(name => name.startsWith('pokecome500 http')).length)")
    check(kept == 1, "前の版のファイルは消える")
    check(not errors, f"例外が出ていない {errors}")
    context.close()
    site.stop()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temporary, sync_playwright() as playwright:
        main(Path(temporary), playwright)
