"""RAM とディスクの保存、タブの間の引き継ぎ（docs/js/ui/saving.js）と、読めないファイルの知らせを Chrome で確かめる。
リポジトリの一番上のフォルダで実行する：

    uv run --no-project --with playwright python tests/saving_test.py

docs/ を手元のサーバーで配る。外へは何も送らない。
"""

import tempfile
from pathlib import Path

from offline_test import ROOT, STATUS, Server, check, until
from playwright.sync_api import sync_playwright

# 見えないブラウザでは、どのタブにもフォーカスがあることになるので、代わりに切り替える
FOCUS = "window.focused = true; document.hasFocus = () => window.focused;"
READY = "window.e500?.core?.cycles > 1500000"
ADDRESS = 0xBA000  # 使っていない RAM


def turn(page, on):
    page.evaluate(f"() => {{ focused = {str(on).lower()}; dispatchEvent(new Event('{'focus' if on else 'blur'}')); }}")


def holds(value):
    return f"window.e500?.core?.dump({ADDRESS}, 1)[0] === {value}"


def put(page, value):
    page.evaluate(f"e500.core.write({ADDRESS}, new Uint8Array([{value}]))")


def main(folder, play):
    site = Server(ROOT / "docs")
    browser = play.chromium.launch(channel="chrome", headless=True)
    context = browser.new_context(locale="ja-JP")
    context.add_init_script(FOCUS)
    errors = []

    def open_page():
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(f"http://localhost:{site.port}/")
        until(page, READY)
        return page

    first = open_page()
    put(first, 11)
    turn(first, False)
    second = open_page()
    until(second, holds(11))
    check(True, "次のタブが、前のタブの RAM を引き継ぐ")
    put(second, 22)
    second.evaluate("e500.disk.write('B.TXT', new Uint8Array([1]))")
    turn(second, False)
    turn(first, True)
    until(first, holds(22))
    until(first, "e500.disk.list().some(f => f.name === 'B.TXT')")
    check(True, "前のタブに戻ると、RAM とディスクを引き継ぐ")

    # 戻って確かめている 0.4 秒の間に、またほかのタブへ移っても、古い状態で上書きしない
    turn(first, False)
    first.wait_for_timeout(300)
    turn(first, True)
    first.wait_for_timeout(50)
    turn(first, False)
    turn(second, True)
    until(second, holds(22))
    second.wait_for_timeout(600)
    put(second, 44)
    turn(second, False)
    second.wait_for_timeout(500)
    turn(second, True)
    second.wait_for_timeout(1000)
    check(second.evaluate("e500.core.dump(0xBA000, 1)[0]") == 44, "タブを素早く行き来しても、最後に書いたものが残る")

    # 前のタブが確かめている間に、このタブへすぐ戻ったら、前のタブは保存をやめる（このタブを閉じた後で、古い状態で上書きしない）。
    # このタブの blur を出さないので、このタブは答えず、前のタブは 0.4 秒確かめ続ける
    turn(first, True)
    turn(first, False)
    turn(second, True)
    second.wait_for_timeout(1500)
    put(second, 55)
    turn(second, False)
    second.close()
    turn(first, False)  # 前のタブが保存しようとする
    first.wait_for_timeout(500)
    turn(first, True)
    until(first, holds(55), 5)
    check(True, "確かめている間にほかのタブが使い始めたら、保存をやめる")

    # 戻って確かめている 0.4 秒の間に書いたものも、ほかのタブへ移るときに保存する
    turn(first, False)
    second = open_page()
    until(second, holds(55))
    turn(second, False)
    second.wait_for_timeout(300)
    turn(second, True)
    put(second, 77)
    second.wait_for_timeout(100)
    turn(second, False)
    turn(first, True)
    until(first, holds(77), 5)
    check(True, "確かめている間に書いたものも保存する")
    second.close()
    put(first, 33)
    turn(first, False)
    until(first, "new Promise(done => setTimeout(() => done(true), 1000))")
    first.reload()
    until(first, f"{READY} && {holds(33)}")
    check(first.evaluate("e500.disk.list().some(f => f.name === 'B.TXT')"), "開き直しても、RAM とディスクが残る")

    # 前に出して保存してあるものを読んでいる間に、このタブが保存しても、自分の古い状態に戻らない
    first.evaluate(f"""async () => {{
      const saving = await import('/js/ui/saving.js');
      e500.core.write({ADDRESS}, new Uint8Array([11]));
      await new Promise(done => setTimeout(done, 300));
      await saving.saveState(false);
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {{
        if (String(key).startsWith('state:')) {{
          IDBObjectStore.prototype.get = get;
          setTimeout(() => {{ e500.core.write({ADDRESS}, new Uint8Array([22])); saving.saveState(false); }});
        }}
        return get.call(this, key);
      }};
      dispatchEvent(new Event('focus'));
    }}""")
    first.wait_for_timeout(1500)
    check(first.evaluate(f"e500.core.dump({ADDRESS}, 1)[0]") == 22, "読んでいる間に保存しても、古い状態に戻らない")

    # 保存してあるものを読めなくても、前に出している間、引き継ぎをやり直し続けない
    first.evaluate("""async () => {
      const other = new BroadcastChannel('pc-e500-web');
      window.takings = 0;
      other.onmessage = e => e.data.taking && takings++;
      focused = false;
      other.postMessage({ taking: `state:builtin:${e500.core.internalKB}` });
      await new Promise(done => setTimeout(done, 500));
      const get = IDBObjectStore.prototype.get;
      window.readable = () => {
        IDBObjectStore.prototype.get = get;
      };
      IDBObjectStore.prototype.get = function (key) {
        if (String(key).startsWith('state:')) throw new Error('read fails');
        return get.call(this, key);
      };
      focused = true;
      dispatchEvent(new Event('focus'));
    }""")
    first.wait_for_timeout(2500)
    check(first.evaluate("takings") <= 1, f"読めなくても、引き継ぎをやり直し続けない（{first.evaluate('takings')} 回）")
    first.evaluate("readable()")

    # フォルダを落とす
    drag = context.new_cdp_session(first)
    data = {"items": [], "files": [str(folder)], "dragOperationsMask": 1}
    for kind in ("dragEnter", "dragOver", "drop"):
        drag.send("Input.dispatchDragEvent", {"type": kind, "x": 300, "y": 300, "data": data})
    until(first, f"{STATUS}.includes('を読めません')")
    check(True, "フォルダを落とすと、読めないと知らせる")
    check(not errors, f"例外が出ていない {errors}")
    browser.close()
    site.stop()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temporary, sync_playwright() as playwright:
        main(Path(temporary), playwright)
