# ソースの案内

[README](README.md) ・ [README (English)](README_en.md)

`docs/` がそのまま公開するページです。JavaScript はモジュール（ES modules）をそのまま使い、変換やまとめる作業はありません。ファイルを直してページを読み直せば、すぐに確かめられます。

## 動きの流れ

1. `index.html` が `js/app.js` を読みます。
2. `app.js` の `boot()` が、コア（`e500core.wasm`）と、保存した ROM があればそれを読み、本体を作り、前回の続きに戻すか、URL のプログラムの読み込みを始めます。
3. `ui/mainloop.js` の `frame()` が、画面の更新のたびに次のことをします。

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"htmlLabels": false, "wrappingWidth": 1000}}}%%
flowchart LR
  A[コントローラーを読む] --> B[読み込みの手順を進める]
  B --> C[本体を進めて音を鳴らす]
  C --> D[液晶のドットの濃さを決める]
  D --> E[画面に描く]
```

公開したサイトでは、`docs/sw.js`（Service Worker）がすべてのファイルをブラウザに残し、次からはそれで開きます。新しい版は、ファイルがすべてそろってから、ページを閉じたときか「更新」を押したときに切り替わります。

画面のキー、PC のキーボード、貼り付け、プログラムの読み込みは、どれも `keyboard.js` の `KeyInput` を通って本体に届きます。

いまの状態（本体、ROM、ディスク、一時停止しているかなど）は、`ui/machine.js` の `app` にまとめてあります。

## `docs/js/`：ページの部品によらない処理

| ファイル | 中身 |
|---|---|
| `app.js` | 始まり。起動だけをする |
| `core.js` | コア（wasm）の呼び出し |
| `keyboard.js` | キーの配線と、キー入力の待ち行列 |
| `bindings.js`・`gamepad.js` | キーの割り当て、コントローラーの読み取り |
| `audio.js`・`audio-worklet.js` | 音（後者は音のスレッドで動く） |
| `screen.js` | 画面全体。表示の切り替えと、押した位置からキーを探すこと |
| `afterimage.js` | 液晶のドットの濃さの変わり方（実機に近い残像） |
| `lcd.js` | 液晶のドットの描き方 |
| `layout.js`・`casedraw.js` | ケースの色と位置の表、ケースとキーの描き方 |
| `loader.js` | BAS・BIN を読み込む手順 |
| `bin.js` | SAVE M の BIN の読み書き |
| `basicram.js` | RAM の中の BASIC と機械語エリア |
| `basicsource.js` | テキストの BASIC を、本体が読める行にする |
| `basictext.js` | 本体が保存した形の BASIC を、テキストに戻す |
| `disk.js` | ポケットディスク（X:） |
| `store.js` | ブラウザの中への保存 |
| `share.js`・`qr.js` | 共有する URL、QR コード |
| `recorder.js` | 録画 |
| `lang.js` | 日本語と英語の切り替え |

## `docs/js/builtin/`：ROM の代わりをする内蔵の本体

ROM がないときは、`core.js` の `Core` の代わりに `BuiltinCore`（`machine.js`）を使います。BASIC やファイルなどの ROM の働きは JavaScript でまね、CPU（wasm のコア）は機械語のプログラムだけを動かします。プログラムが ROM の入口を呼ぶと、CPU はそこで止まり、`machine.js` が働きをまねてから、呼んだところへ戻します。

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"htmlLabels": false, "wrappingWidth": 1000}}}%%
flowchart LR
  A[BASIC の文を実行] -->|CALL| B[CPU が機械語を動かす]
  B -->|ROM の入口を呼ぶ| C[JavaScript が働きをまねる]
  C -->|戻る| B
  B -->|RETF| A
```

待つことのある働き（キー入力、音、時間のかかる命令など）はジェネレーターで書き、`yield` で待つサイクル数を渡します。

| ファイル | 中身 |
|---|---|
| `machine.js` | 内蔵の本体。CPU と JavaScript の働きの切り替え、時間、状態の保存 |
| `system.js`・`image.js` | 起動と RAM の置き方、機械語のプログラムが読む表と入口の印 |
| `cpu.js`・`bytes.js`・`tables.js`・`errors.js` | レジスタの番号と時間、文字とバイトの変換、字形とキーの表、エラー |
| `screen.js`・`keys.js` | 画面、キー |
| `iocs.js`・`calc.js`・`fcs.js` | 機械語のプログラムが使う IOCS、その計算、ファイルの働き |
| `blocks.js`・`files.js` | RAM の区画、ドライブと開いたファイル |
| `basic.js` | BASIC のプロンプトと、文を順に実行するところ |
| `statements.js`・`console.js`・`drawing.js`・`filestatements.js` | 文の働き（制御など、入出力、点と線、ファイル） |
| `expr.js`・`num.js`・`math.js`・`print.js` | 式、10 進の数、数学の関数、数の表示の形 |
| `program.js`・`vars.js`・`tokenizer.js` | プログラム、変数、中間コード |
| `editor.js`・`listview.js` | 行の入力、LIST の一覧 |

状態の形を変えたら、`machine.js` の `StateVersion` を 1 つ上げます。前の版の状態は、RAM の中身だけを引き継ぎます。

## `docs/js/ui/`：ボタンとウィンドウ

| ファイル | 中身 |
|---|---|
| `dom.js`・`message.js`・`fields.js` | 要素を取る・ボタンに動きを付ける、知らせる文、入力欄の読み取り |
| `machine.js` | 動かしている本体と、いまの状態（`app`） |
| `mainloop.js` | メインループ |
| `controls.js` | タッチ、PC のキーボード、貼り付け、コントローラー |
| `touchpad.js` | 「ゲーム」の表示の十字キーとボタン |
| `view.js` | 表示の切り替え |
| `volume.js` | 音のボタンと音量の調整 |
| `toolbar.js` | 一時停止、残像、リセット、初期化 |
| `saving.js` | 本体の状態とディスクの保存、タブの間の引き継ぎ |
| `programs.js`・`urlprogram.js` | プログラムの読み込みの開始、URL で指定したプログラム |
| `loadwindow.js`・`savewindow.js`・`diskwindow.js` | LOAD、SAVE、ディスクの中身の画面 |
| `sharewindow.js`・`xwindow.js` | 共有の画面、X で共有 |
| `romwindow.js` | ROM を選ぶ画面 |
| `recordwindow.js` | 録画のボタンと保存の画面 |
| `keysettings.js` | キーの割り当ての画面（PC のキーボードとコントローラーのタブ） |
| `homescreen.js` | 全画面、ホーム画面のアイコン |
| `offline.js` | オフラインで使う準備と、新しい版の知らせ |
| `helpwindow.js` | 使い方の画面、言語と画面のテーマ色の切り替え |

## 直すときの決まり

- 画面に出す文は、日本語と英語の両方を書きます。JavaScript では `tr("日本語", "English")`、`index.html` では `lang="ja"` と `lang="en"` の要素です。
- 色は `css/style.css` の初めにある変数を使います。黒と白の 2 組があるので、両方で見え方を確かめます。
- 関数には、すること、引数、戻り値、出す例外を JSDoc で書きます。
- `docs/js/` のファイルは、`ui/` のファイルを使いません（`app.js` だけは例外）。
- `docs/` の中を変えたら、`node tools/offline.mjs` で、オフラインで使うファイルの一覧（`docs/sw.js`）を作り直します。忘れると、前に開いた人に新しい版が届きません。`node tests/files.test.mjs` で確かめられます。
- `.js` のファイルを足したり消したりしたら、`index.html` の `modulepreload` の一覧も直します。`node tests/files.test.mjs` で、この 2 つの決まりと、import が輪になっていないことを確かめられます。
- `index.html` の CSP は、`<script>` の中身を sha256 の値で許しています。中身を変えたら値も直します（違っていれば `node tests/files.test.mjs` が正しい値を出します）。`index.html` に `style=` と `onclick=` などは書きません。
- 整形は `npx prettier --write docs/index.html docs/js docs/css docs/sw.js tests tools/offline.mjs` です。整形してから一覧を作り直します。
