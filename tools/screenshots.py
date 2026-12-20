"""README.md と README_en.md の画像（images/）を撮り直す。リポジトリの一番上のフォルダで実行する：

    uv run --no-project --with playwright --with pillow python tools/screenshots.py

images/ に日本語の画面を、images/en/ に README_en.md 用の英語の画面を入れる（言葉の写らない画像は共通）。
Chrome を使う。公開サイトにはつながず、手元の docs/ を公開時の URL で開いたことにして撮る
（共有の URL と QR コードが公開時と同じになる）。ゲームの画面には、隣のフォルダの pc-e500_games を使う。
"""

import base64
import io
import json
import mimetypes
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
OUT = ROOT / "images"
GAME = ROOT.parent / "pc-e500_games" / "Assembler" / "PokeRacer" / "POKERACE.BIN"
SITE = "https://e500web.github.io/"
SHORT_URL = "https://is.gd/SWFbTP"  # HELLO.BAS を開く、本物の短縮 URL
PC = (1200, 660)
PHONE = (390, 760)
PHONE_WIDE = (844, 390)
IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
    "CriOS/130.0.0.0 Mobile/15E148 Safari/604.1"
)

mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".js")

# 画像に重ねる印：番号の丸と、キーを囲む枠・名札。
MARKS = """
(items) => {
  for (const m of items) {
    const add = css => {
      const el = document.createElement("div");
      el.className = "shot-mark";
      el.style.cssText = "position:fixed;z-index:99;pointer-events:none;box-sizing:border-box;" + css;
      document.body.append(el);
      return el;
    };
    if (m.frame) add(`left:${m.x}px;top:${m.y}px;width:${m.w}px;height:${m.h}px;border:3px solid #ffb02e;border-radius:8px`);
    const tag = add(
      `left:${m.x + m.w / 2}px;top:${m.y + m.h + (m.frame ? -4 : 5)}px;transform:translateX(-50%);` +
        `background:#ffb02e;color:#1e2024;font:bold ${m.frame ? "12px/15px" : "14px/20px"} system-ui,'Noto Sans JP',sans-serif;text-align:center;` +
        (m.frame ? "padding:0 5px;border-radius:4px;white-space:nowrap" : "width:20px;height:20px;border-radius:50%"),
    );
    tag.textContent = m.text;
  }
}
"""

# 本体のキー → PC のキー（README.md の表と同じ）。
PC_KEYS = {
    "ON/BRK": "Esc",
    "F1": "F1",
    "F2": "F2",
    "F3": "F3",
    "F4": "F4",
    "F5": "F5",
    "MENU": "F6",
    "BASIC": "F7",
    "2ndF": "F8",
    "BS": "Backspace",
    "DEL": "Delete",
    "INS": "Insert",
    "ENTER": "Enter",
    "LEFT": "←",
    "RIGHT": "→",
    "UP": "↑",
    "DOWN": "↓",
}

# 上に並ぶボタン（左から）：要素の id → 画像の名前。
BUTTONS = {
    "btnProgram": "load",
    "btnSave": "save",
    "btnPause": "pause",
    "btnSound": "sound",
    "btnRecord": "record",
    "btnShare": "share",
    "btnFull": "full",
    "viewMode": "view",
    "btnKeys": "keys",
    "btnReset": "reset",
    "btnRom": "rom",
    "btnAfterimage": "afterimage",
    "btnHelp": "help",
}


def serve(route):
    """公開サイトへの要求に、手元の docs/ のファイルを返す。"""
    name = route.request.url[len(SITE) :].split("?")[0] or "index.html"
    file = DOCS / name
    if file.is_file():
        route.fulfill(path=file, content_type=mimetypes.guess_type(name)[0] or "application/octet-stream")
    else:
        route.fulfill(status=404)


def shorten(route):
    """is.gd への要求に、決まった短縮 URL を返す（外には何も送らない）。"""
    body = json.dumps({"shorturl": SHORT_URL})
    route.fulfill(body=body, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"})


class Shot:
    """開いたページ 1 つ。with で使う。"""

    def __init__(self, size, query="", scale=1.5, script="", lang="ja", **context):
        """lang：表示の言語（"ja" か "en"）。script：ページのスクリプトより先に動かす JavaScript。context：new_context() に渡すもの。"""
        self.size, self.query, self.scale, self.script, self.context = size, query, scale, script, context
        self.locale = {"ja": "ja-JP", "en": "en-US"}[lang]
        self.out = OUT if lang == "ja" else OUT / lang

    def __enter__(self):
        self.playwright = sync_playwright().start()
        self.browser = self.playwright.chromium.launch(
            channel="chrome", headless=True, args=["--lang=" + self.locale]
        )
        viewport = {"width": self.size[0], "height": self.size[1]}
        context = self.browser.new_context(
            bypass_csp=True,  # 撮るときだけの CSS を足せるようにする
            service_workers="block",  # 手元のファイルをそのまま撮る
            viewport=viewport, device_scale_factor=self.scale, locale=self.locale, **self.context
        )
        context.route("**/*", lambda route: route.abort())
        context.route(SITE + "**", serve)
        context.route("https://is.gd/**", shorten)
        context.add_init_script(self.script)
        self.page = context.new_page()
        self.page.goto(SITE + self.query)
        self.page.wait_for_function("window.e500?.core?.cycles > 0")  # 起動し終わると動き出す
        return self

    def __exit__(self, *_):
        self.browser.close()
        self.playwright.stop()

    def wait(self, seconds):
        self.page.wait_for_timeout(seconds * 1000)

    def quiet(self):
        """知らせる文が消えるのを待ち、押したボタンの枠も消す。"""
        self.page.evaluate("document.activeElement?.blur()")
        self.page.wait_for_function("document.querySelector('#status').hidden", timeout=60000)

    def key(self, name, hold=0.12):
        self.page.keyboard.press(name, delay=hold * 1000)
        self.wait(0.1)

    def type(self, line):
        for ch in line:
            self.page.keyboard.press(ch, delay=70)
            self.wait(0.04)
        self.key("Enter")
        self.wait(0.4)

    def load(self, file):
        self.page.click("#btnProgram")
        self.page.set_input_files("#progFile", file)
        self.page.click("#progLoad")

    def save(self, name, clip=None, selector=None):
        """撮って images/ に入れる。clip は (x, y, w, h)、selector はその要素だけ。"""
        if selector:
            png = self.page.locator(selector).screenshot()
        elif clip:
            png = self.page.screenshot(clip=dict(zip(("x", "y", "width", "height"), clip)))
        else:
            png = self.page.screenshot()
        Image.open(io.BytesIO(png)).convert("RGB").save(self.out / name, optimize=True)

    def lcd(self):
        """本体の液晶の範囲 (x, y, w, h)。"""
        r = self.page.evaluate(
            "(() => { const r = e500.screen.lcdRect(), c = document.querySelector('#lcd').getBoundingClientRect();"
            "return [r.x + c.x, r.y + c.y, r.w, r.h]; })()"
        )
        return tuple(r)


def drive(shot):
    """POKE RACER を読み込み、走っているところまで進める。"""
    shot.load(GAME)
    shot.page.evaluate("document.activeElement?.blur()")
    shot.wait(5)
    for _ in range(3):
        shot.key(" ", 0.2)
        shot.wait(1.5)
    shot.wait(6)
    shot.quiet()


def game(lang):
    with Shot(PC, lang=lang) as s:
        drive(s)
        s.save("main.png")
        s.page.set_viewport_size({"width": PC[0], "height": 460})
        s.page.select_option("#viewMode", "screen")
        s.wait(0.5)
        s.save("view-screen.png")


def afterimage():
    """残像を使わないときと使うときの液晶。"""
    with Shot(PC) as s:
        drive(s)
        s.save("afterimage-off.png", clip=s.lcd())
        s.page.click("#btnAfterimage")
        s.wait(1)
        s.save("afterimage-on.png", clip=s.lcd())


def light(lang):
    """白い色の画面。"""
    with Shot(PC, lang=lang, query="?bas=samples/HELLO.BAS", script="localStorage.setItem('theme', 'light');") as s:
        s.wait(6)
        s.quiet()
        s.save("light.png")


def game_phone(lang):
    with Shot(PHONE, scale=2, lang=lang, has_touch=True, is_mobile=True) as s:
        drive(s)
        s.save("view-split.png")


def game_view(lang):
    """横向きのスマホの「ゲーム」の表示。"""
    with Shot(PHONE_WIDE, query="?view=game", scale=2, lang=lang, has_touch=True, is_mobile=True) as s:
        drive(s)
        s.save("view-game.png")


def buttons(lang):
    with Shot((1080, 660), lang=lang) as s:
        marks = []
        for i, name in enumerate(BUTTONS):
            box = s.page.locator("#" + name).bounding_box()
            marks.append({"x": box["x"], "y": box["y"], "w": box["width"], "h": box["height"], "text": str(i + 1)})
        s.quiet()
        s.page.evaluate("document.querySelector('#stage').style.visibility = 'hidden'")
        s.page.evaluate(MARKS, marks)
        s.save("buttons.png", clip=(0, 0, 1080, 76))


def button_icons(lang):
    """README のボタンの表に入れる、ボタン 1 つずつの画像。角の外は透明にする。"""
    with Shot((1080, 660), scale=3, lang=lang) as s:
        s.quiet()
        s.page.add_style_tag(content="html, body, #bar { background: transparent !important; border-color: transparent !important }")
        for id, name in BUTTONS.items():
            if lang == "ja" or id == "viewMode":  # 言葉で絵が変わるのは、表示の切り替えだけ
                s.page.locator("#" + id).screenshot(path=s.out / f"button-{name}.png", omit_background=True)


def keyboard(lang):
    with Shot(PC, lang=lang) as s:
        s.wait(3)
        s.quiet()
        rects = s.page.evaluate(
            """(names) => {
              const p = e500.screen.pieces[0], c = document.querySelector("#lcd").getBoundingClientRect();
              return e500.screen.keys.filter(k => names[k.id]).map(k => ({
                x: c.x + p.ox + (k.x - p.src.x) * p.scale, y: c.y + p.oy + (k.y - p.src.y) * p.scale,
                w: k.w * p.scale, h: k.h * p.scale, text: names[k.id], frame: true }));
            }""",
            PC_KEYS,
        )
        missing = set(PC_KEYS.values()) - {r["text"] for r in rects}
        assert not missing, missing
        s.page.evaluate(MARKS, rects)
        s.save("keys.png", clip=(0, 48, PC[0], PC[1] - 48))


def basic():
    with Shot(PC) as s:
        s.wait(4)
        s.save("basic-1.png", clip=s.lcd())
        s.type("PRINT 1+2")
        s.save("basic-2.png", clip=s.lcd())
        s.key("F7")
        s.wait(1)
        s.type("10 FOR I=1 TO 3")
        s.type('20 PRINT "HELLO";I')
        s.type("30 NEXT I")
        s.save("basic-3.png", clip=s.lcd())
        s.key("F7")
        s.wait(1)
        s.type("RUN")
        s.wait(1)
        s.save("basic-4.png", clip=s.lcd())


def dialogs(lang):
    with Shot((700, 1100), lang=lang, query="?bas=samples/HELLO.BAS") as s:
        s.wait(6)
        s.quiet()
        s.page.evaluate("document.querySelector('#stage').style.visibility = 'hidden'")
        s.page.click("#btnProgram")
        s.save("program.png", selector="#dlgProgram")
        s.page.click("#progCancel")
        s.page.click("#btnSave")
        s.save("save.png", selector="#dlgSave")
        s.page.click("#saveDisk")
        for name, file in (("HELLO.BAS", DOCS / "samples" / "HELLO.BAS"), ("GAME.BIN", GAME)):
            s.page.evaluate("([name, bytes]) => e500.disk.write(name, new Uint8Array(bytes))", [name, list(file.read_bytes())])
        s.page.wait_for_function("document.querySelectorAll('#diskFiles tr').length === 2")
        s.page.evaluate("document.querySelector('#diskTemporary').hidden = true")
        s.save("disk.png", selector="#dlgDisk")
        s.page.click("#diskClose")
        s.page.click("#btnRom")
        s.wait(0.3)
        s.save("rom.png", selector="#dlgRom")
        s.page.click("#romClose")
        s.page.click("#btnShare")
        s.wait(0.8)
        s.save("share.png", selector="#dlgShare")
        s.page.click("#shareX")
        s.page.wait_for_selector("#dlgX[open]")
        s.wait(0.8)
        s.save("share-x.png", selector="#dlgX")


def bindings(lang):
    """キーの割り当ての画面。コントローラーは、A を押しているものをつないだことにする。"""
    pad = """
      const button = i => ({ pressed: i === 0, value: i === 0 ? 1 : 0 });
      const pad = { id: "Xbox 360 Controller (XInput STANDARD GAMEPAD)", index: 0, connected: true, mapping: "standard",
        axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => button(i)) };
      navigator.getGamepads = () => [pad];
    """
    with Shot((700, 900), lang=lang, script=pad) as s:
        s.page.click("#btnKeys")
        s.wait(0.3)
        s.save("bindings-pad.png", selector="#dlgKeys")
        s.page.click("#tabKeys")
        s.page.evaluate("document.activeElement?.blur()")
        s.save("bindings.png", selector="#dlgKeys")


def record(lang):
    with Shot(PC, lang=lang) as s:
        drive(s)
        s.page.click("#btnRecord")
        s.wait(4)
        s.page.click("#btnRecord")
        s.page.wait_for_selector("#dlgRecord[open]")
        s.page.evaluate(
            """() => {
              const name = "PC-E500_20261219_120000.mp4";
              recordInfo.textContent = recordInfo.textContent.replace(/PC-E500_\\d+_\\d+\\.\\w+/, name);
              return new Promise(done => { recordVideo.onseeked = done; recordVideo.currentTime = 1; });
            }"""
        )
        s.page.evaluate("document.activeElement?.blur()")
        s.wait(4)  # 再生の操作が落ち着くのを待つ
        s.save("record.png", selector="#dlgRecord")


def iphone(lang):
    no_fullscreen = "Object.defineProperty(document, 'fullscreenEnabled', { value: false });"
    phone = dict(scale=2, lang=lang, has_touch=True, is_mobile=True, user_agent=IPHONE)
    with Shot(PHONE, query="?bas=samples/HELLO.BAS", script=no_fullscreen, **phone) as s:
        s.wait(6)
        s.quiet()
        s.page.click("#btnFull")
        s.wait(0.5)
        s.save("home-icon.png")


def site_qr():
    """サイトの URL の QR コード。共有の画面と同じ docs/js/qr.js で描く。"""
    with Shot(PC) as s:
        data = s.page.evaluate(
            """async (site) => {
              const { encodeQr, drawQr } = await import("./js/qr.js");
              const canvas = document.createElement("canvas");
              drawQr(canvas, encodeQr(new TextEncoder().encode(site), "M"), 480);
              return canvas.toDataURL("image/png");
            }""",
            SITE,
        )
        image = Image.open(io.BytesIO(base64.b64decode(data.split(",")[1])))
        image.convert("1").save(OUT / "site-qr.png", optimize=True)


if __name__ == "__main__":
    (OUT / "en").mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(4) as pool:
        jobs = {f.__name__: pool.submit(f) for f in (basic, afterimage, site_qr)}
        for f in (game, game_phone, game_view, light, keyboard, buttons, button_icons, bindings, dialogs, iphone):
            jobs |= {f"{f.__name__} {lang}": pool.submit(f, lang) for lang in ("ja", "en")}
    with ThreadPoolExecutor(1) as alone:  # 録画は、ほかの撮影と重なると動画が短くなることがある
        jobs |= {f"record {lang}": alone.submit(record, lang) for lang in ("ja", "en")}
    for name, job in jobs.items():
        error = job.exception()
        print(f"{name}: {'NG ' + str(error) if error else 'OK'}")
