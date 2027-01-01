# PC-E500 Web Emulator PokeComE500Web

![PokeComE500Web logo](images/e500web_logo.gif)

[日本語](README.md)

An emulator of the SHARP PC-E500 pocket computer that runs in the browser, on PCs and on phones.

**Site: <https://e500web.github.io/>**

<img src="images/site-qr.png" alt="QR code of the site's URL" width="160">

Scan this QR code to open it on a phone.

![PokeComE500Web running a racing game](images/en/main.png)

- **No ROM needed.** The emulator itself does what the ROM does, such as BASIC and files ([What works without a ROM](#what-works-without-a-rom)). It uses neither the program nor the font of the genuine ROM ([evidence](#evidence-that-sharps-rom-is-not-used)).
- **256KB of internal RAM.** That is more than the real machine's standard 32KB, so large programs fit.
- **Your own ROM works too.** You can use the 256KB ROMs of the PC-E500 and others, and the 384KB ROMs of the PC-E500S, E650 and U6000 (the case stays that of the PC-E500). The ROM is kept only in the browser on your device and is never sent anywhere.
- **Programs in the URL.** A BAS or BIN given in the URL is loaded and run when the page opens.
- **Sharing.** Turn the program you loaded, or the BASIC program in RAM, into a URL, and pass it on as a QR code or a short URL.
- **Made for phones too.** Press the keys on the screen with your fingers. When the phone is upright, the case is shown in two parts.
- **Works offline.** Open it once, and it runs without a connection too.
- **Screen-only view.** Switch at the top right.
- **Game view.** It puts a D-pad and four buttons under the screen.
- **An afterimage like the real machine's.** The dots of the LCD fade as slowly as on the real one.
- **Dark or light colors.** Choose the one you like.
- **Your own key bindings.** They work for the PC keyboard and for controllers (gamepads).
- **Recording.** The screen and sound become a 1280×720 video.
- **English and Japanese.** The page follows the language of the browser.

## Contents

- [Getting started](#getting-started)
- [Buttons](#buttons)
- [Keys](#keys)
- [Loading a program](#loading-a-program)
- [Saving a program](#saving-a-program)
- [The pocket disk (X:)](#the-pocket-disk-x)
- [Programs in the URL](#programs-in-the-url)
- [Sharing](#sharing)
- [View](#view) ([Afterimage](#afterimage), [Colors](#colors))
- [Recording](#recording)
- [Using it offline](#using-it-offline)
- [Language](#language)
- [Using your own ROM](#using-your-own-rom), [What works without a ROM](#what-works-without-a-rom), [Evidence that Sharp's ROM is not used](#evidence-that-sharps-rom-is-not-used)
- [Saving, resetting, starting afresh](#saving-resetting-starting-afresh)
- [What is where](#what-is-where), [Building and testing](#building-and-testing), [License](#license)
- [Changelog](CHANGELOG_en.md)

## Getting started

BASIC is ready as soon as the site opens. Sound comes on once you press the screen or a key (browsers do not allow sound before that).

This is how to use BASIC. On a PC keyboard, the BASIC key is F7.

| | |
|---|---|
| ![The screen after start-up](images/basic-1.png)<br>**1.** The screen after start-up. RUN is lit at the top, and commands run at once. | ![PRINT 1+2 answered with 3](images/basic-2.png)<br>**2.** After typing `PRINT 1+2`. Press Enter after each line. |
| ![A program typed in](images/basic-3.png)<br>**3.** Press the BASIC key to change to PRO, and type in a program with line numbers. | ![The program has run](images/basic-4.png)<br>**4.** Go back to RUN with the BASIC key, then type `RUN`. |

To stop a running BASIC program, press ON (BREAK), which is Esc on a PC keyboard. If BREAK does not stop a program, as with some machine-code ones, press ⟲ (reset) at the top (RAM is kept).

## Buttons

![The buttons at the top](images/en/buttons.png)

| No. | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Button&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | What it does |
|---|---|---|
| 1 | <img src="images/button-load.png" alt="LOAD" height="28"> | [Loads a program](#loading-a-program) |
| 2 | <img src="images/button-save.png" alt="SAVE" height="28"> | [Saves a program](#saving-a-program) |
| 3 | <img src="images/button-pause.png" alt="Pause" height="28"> | Pauses. Press again to resume |
| 4 | <img src="images/button-sound.png" alt="Volume" height="28"> | Shows the volume. Move the bar to change it, or press the button beside it to turn the sound off and on. Press 🔊 again or press elsewhere to close it |
| 5 | <img src="images/button-record.png" alt="Record" height="28"> | Starts [recording](#recording). Press again to stop |
| 6 | <img src="images/button-share.png" alt="Share" height="28"> | [Shares by URL or QR code](#sharing) |
| 7 | <img src="images/button-full.png" alt="Full screen" height="28"> | [Switches to full screen](#full-screen) |
| 8 | <img src="images/en/button-view.png" alt="View" height="28"> | [Switches the view](#view) |
| 9 | <img src="images/button-keys.png" alt="Key bindings" height="28"> | Changes the [key bindings](#key-bindings) |
| 10 | <img src="images/button-reset.png" alt="Reset" height="28"> | Resets the machine (RAM is kept) |
| 11 | <img src="images/button-rom.png" alt="ROM" height="28"> | [Chooses the ROM](#using-your-own-rom) |
| 12 | <img src="images/button-afterimage.png" alt="Afterimage" height="28"> | Turns on the [afterimage like the real machine's](#afterimage). Press again to turn it off |
| 13 | <img src="images/button-help.png" alt="Help" height="28"> | Shows the help. Also where you change the [language](#language) and the [colors](#colors), and start the machine afresh |

In a narrow window, LOAD and SAVE show only their icons too. Button 9 is left out at the width of a phone held upright. Turn the phone sideways to see it.

Progress and errors appear over the bottom of the page and go away after a while.

## Keys

Press the keys on the screen or type on the PC keyboard. Letters and digits are the same keys on both. The others start out as follows.

![PC keys for the keys of the machine](images/en/keys.png)

| PC key | Key of the machine |
|---|---|
| Esc | ON / BREAK |
| F1 to F5 | PF1 to PF5 |
| F6, F7, F8 | MENU, BASIC, 2ndF |
| Backspace, Delete, Insert | BS, DEL, INS |
| Enter, arrow keys | Enter, arrow keys |
| Ctrl+letter | CTRL+letter |
| Ctrl+V | Types the text on the clipboard |

A short press on SHIFT or CTRL on the screen keeps it down until the next key. After a long press, or when another key is pressed while it is held, it comes up when you let go. The PC's Shift on its own holds the machine's SHIFT while it is down (for games that use SHIFT as a button).

Ctrl+V waits for the machine to finish each line before it sends the next one. For a long program, pasting it into "LOAD" is faster.

### Key bindings

The controller button at the top opens a window where you choose which PC keys and controller buttons press the keys of the machine. Changes take effect at once and are saved in the browser. The window has two tabs, "PC keyboard" and "Controller".

#### PC keyboard

<img src="images/en/bindings.png" alt="The key bindings for the PC keyboard" width="560">

The table lists the keys of the machine that a PC keyboard does not have (MENU, BASIC, 2ndF, the function keys and so on). Next to each are the PC keys that press it.

- **Add**: press ＋, then the PC key you want. If it was used for another key of the machine, it moves from there.
- **Remove**: press a label with ✕.
- **Check**: when nothing is waiting, press a PC key. Its key of the machine is named, and the row lights up if it is in the table.
- **Put back**: if you use a letter, F1 or the like for another key of the machine, the key it used to press appears at the top of the table under "Changed from the defaults". Press ＋ there and then the original key to put it back. "Restore defaults" puts all the PC keys back.

#### Controller

<img src="images/en/bindings-pad.png" alt="The key bindings for the controller" width="560">

A controller can be used once it is connected and you have pressed any button on it. While one is connected, the window opens at this tab.

Each button of the controller has a row. Choose its key of the machine in the right-hand list, and SHIFT or CTRL in the list before it to press both together. Press a button on the controller and its row lights up.

You can also choose one of two ready-made sets, and then change the buttons one by one.

| Button | Number keys 2, 4, 6, 8 (at first) | Cursor keys |
|---|---|---|
| D-pad, left stick | 8, 2, 4, 6 | ↑, ↓, ◀, ▶ |
| A | SPACE | SPACE |
| B, Start | Enter | Enter |
| X, Y | 5, 0 | SHIFT, 2ndF |
| Back | ON / BREAK | ON / BREAK |

## Loading a program

Press "LOAD", give the program in one of these ways, and press "Load" in the window.

<img src="images/en/program.png" alt="The dialog that loads a program" width="560">

- **File**: choose a BAS or BIN file on your device.
- **URL**: enter where the BAS or BIN file is.
- **BASIC source**: paste the text. "Make a URL and QR code of the source" opens the [sharing](#sharing) window with a URL that holds the source, and its QR code. Closing it brings you back here.

Clear "Run it after loading" to load without running. On a PC you can also drop a file on the page (it runs right away).

- **A text BAS** is read with the machine's own `LOAD` (which runs fast meanwhile). Lines without a line number are skipped, and you are told how many (a file with more such lines than numbered ones, or a web page, is not loaded). If the machine refuses a line, such as one that is too long, loading stops and tells you its number.
- **A BAS saved by the machine (tokenized)** goes straight into RAM.
- **A BIN** is a file with the SAVE M header. If it loads outside the machine-code area, that area is reserved first.
- **An E500** is the machine-code area and the BASIC program, saved with "Save state" in the PC version (Windows, Ubuntu) of the emulator. It replaces the BASIC program, widens the machine-code area if it is smaller than when saved, then writes the machine code. To run it, `RUN` is typed when it has BASIC, otherwise `CALL` as for a BIN.

The address to CALL a BIN at comes from, in this order: `call` in the URL, the run address in the header of the file, a `CALL &H...` in the BASIC program in RAM, the start of the BIN.

If a machine-code program is running when you load the next program, the machine is reset first to stop it (RAM is kept).

### Running it again

When there is a program in RAM, "Run the program in RAM again" appears at the top of the "LOAD" window. It starts a finished program again without loading it. If the program is still running, it is stopped and started from the beginning.

- **BASIC (RUN)**: runs the BASIC program in RAM with `RUN`.
- **Machine code (CALL)**: does a `CALL` to the address beside it. This is the address of the BIN loaded last, and you can change it.

## Saving a program

"SAVE" makes a file of a program in the machine and downloads it to your device. "LOAD" reads the file again.

<img src="images/en/save.png" alt="The dialog that saves a program" width="560">

- **BASIC**: the program in RAM becomes a `.BAS` file, in one of two forms.
  - **The machine's form**: the same tokens as `SAVE` on the machine. Nothing is lost, and it loads fast.
  - **Text**: for reading and editing on a PC. Half-width kana are kept, and symbols such as box-drawing characters become "?". "LOAD" brings the kana back too.
- **Machine code**: a range of memory becomes a `.BIN` file with the header of `SAVE M`. Enter the start and end addresses in hexadecimal. At first they hold the range of the BIN loaded last, or the machine-code area. The CALL address, if you enter one, becomes the run address in the header.

A BASIC program with a password (`PASS`), or one put into text form with the `TEXT` command, cannot be saved.

## The pocket disk (X:)

A virtual pocket disk is connected, so `SAVE`, `LOAD`, `FILES`, `OPEN` and so on work on the machine.

```basic
SAVE "X:TEST"
LOAD "X:TEST"
```

- A file saved with `SAVE` or `SAVE M` is also downloaded to your device at the same time. If you save several in a row, the browser may ask whether to allow multiple downloads.
- `X:` may be left out. It is the default drive after starting; using another drive makes that one the default. Files saved on the RAM disk (`E:`) are not downloaded.
- Files written with `OPEN` and `PRINT #`, or made with `COPY`, stay on the disk but are not downloaded.

To see the files on the disk:

1. Press "📂 LOAD" or "💾 SAVE" in the row of buttons at the top.
2. Press "Disk contents" near the bottom of the window that opens.

<img src="images/en/disk.png" alt="The window with the contents of the pocket disk" width="560">

- "Download" saves a file to your device, and "Delete" removes it from the disk.
- The contents of the disk are saved in the browser and are still there next time. All ROMs use the same disk. Changes made while a program from the URL is used are not saved, and only program and data files (BAS, BIN, TXT, DAT, ASC, CSV, or no extension) are then downloaded at the same time.

## Programs in the URL

Add these to the URL of the site to load a program when it opens.

| Write | Meaning |
|---|---|
| `?bas=GAME.BAS` | Loads a BAS (text, or one the machine saved) and RUNs it |
| `?bin=GAME.BIN` | Loads a SAVE M BIN and CALLs it |
| `&call=BA000` | Address to CALL the BIN at (hex) |
| `&reserve=1000` | Sets the machine-code area to this size before loading (bytes in hex; 0 gives it back). Works without a program too (an area that is already larger is then left as it is) |
| `&run=0` | Loads without running |
| `?basic=10%20PRINT%201` | BASIC source itself (URL-encoded) |
| `?z=…&n=GAME.BAS` | A program compressed into the URL (made by "Share") |
| `&view=screen` | Opens in the screen-only view (`whole`: the whole case, `split`: in two parts, `game`: the game view) |
| `&rom=builtin` | Runs without a ROM even if you saved your own |
| `&lang=en` | Shows the page in English (`ja`: Japanese) |

Example: <https://e500web.github.io/?bas=samples/HELLO.BAS> (loads and runs the sample HELLO.BAS)

The URL of a file is a path relative to the page, or a URL on another site. Another site has to allow loading from other sites. GitHub does: `github.com/…/raw/…` and `github.com/…/blob/…` URLs are turned into `raw.githubusercontent.com` ones before loading.

## Sharing

The share button makes a URL that loads and runs a program as soon as it is opened, and the QR code of that URL.

<img src="images/en/share.png" alt="The dialog that makes the URL and QR code" width="560">

You can share:

- the program loaded last (by its URL, if it is a file on another site)
- the BASIC program in RAM now
- the BASIC source pasted into "LOAD" (when you come from "Make a URL and QR code of the source" there)
- no program (just this site)

"View when opened" chooses the view of the page: whole, split, screen only or game (`view=`). "Game" suits games played on a phone.

For a BIN you can give the CALL address (leave it empty to choose automatically). You can also give the size of the machine-code area to reserve (`reserve=`).

The program itself is compressed with deflate, written in base64url and put in `z` in the URL. Nothing is stored on a server. If the URL is long, "Make short URL" shortens it (up to 5,000 characters). In a URL over 4,000 characters, `z` goes after `#` (`?n=GAME.BIN#z=…`). Only this button and "Share on X" send the URL to the outside service [is.gd](https://is.gd/).

The longer the URL, the finer the squares of the QR code. For BASIC source over about 400 bytes, a short URL gives a coarser QR code that is easier to scan. About 9,000 bytes of source fit in a URL that can be shortened. For a larger program, put the file on GitHub or a similar place, load it by its URL and then share: the URL stays short whatever the size.

### Share on X

"Share on X" makes a short URL and a picture with the screen of the machine and the QR code to post on X. The screen is as it was when you pressed the share button. It is left out when you share pasted source.

<img src="images/en/share-x.png" alt="The dialog for posting on X" width="560">

- PC: it shows the picture and the steps. Press "Copy the picture and open X", then press Ctrl+V (⌘V on a Mac) in the text box of the post page to attach the picture. The post page of X cannot take a picture any other way.
- Phone: it hands the picture and text to the share menu. Choose X in the list.

## View

The list at the top right switches between the whole case, the case in two parts, the screen only and the game view. "Auto" picks whole or split by the shape of the window.

| Split (for upright phones) | Screen only |
|---|---|
| <img src="images/en/view-split.png" alt="The case in two parts on a phone" width="260"> | <img src="images/en/view-screen.png" alt="Only the LCD" width="520"> |

Double-click or double-tap the screen to leave the screen-only view.

### Game

This view is for playing with a phone held sideways. A D-pad appears under the LCD on the left, and the A, B, X and Y buttons on the right.

<img src="images/en/view-game.png" alt="A D-pad and four buttons under the LCD on a phone held sideways" width="640">

- The D-pad also works diagonally. Slide your finger without lifting it to change the direction. You can press the D-pad and the buttons together.
- Each button shows the key of the machine it presses. Change the keys in the "Controller" tab of the [key bindings](#key-bindings). They are the same as those of the D-pad and the A, B, X and Y buttons of a controller.
- Switch to full screen with ⛶ to make the LCD larger.

### Full screen

⛶ at the top right switches to full screen.

- Android, PC: press ⛶ for full screen, and again to go back. Opened from an icon made with "Add to Home screen", it is full screen from the start.
- iPhone: browsers there (Safari, Chrome and others) cannot show a page full screen, so ⛶ shows how to put an icon on the Home Screen. Opened from the icon, the emulator has no address bar. The ROM and RAM used in the browser are not carried over.

The icon starts at the URL that was open when you made it. Open a URL with a program first, and the icon starts that program.

<img src="images/en/home-icon.png" alt="The steps shown by ⛶ on an iPhone" width="260">

### Afterimage

The button to the left of ？ turns an afterimage like the real machine's on and off. The button is green while it is on.

| Off (at first) | On |
|---|---|
| <img src="images/afterimage-off.png" alt="The LCD in a racing game without the afterimage" width="420"> | <img src="images/afterimage-on.png" alt="The LCD with faint traces of what moved" width="420"> |

How fast the dots come on and fade was measured by filming real machines. A 256KB ROM gets the LCD of the PC-E500, and a 384KB ROM that of the PC-E650. Recordings and the picture for X show it too.

### Colors

"Colors" in the help (？) switches between dark and light. Your choice is used the next time too. The case and the recordings do not change.

<img src="images/en/light.png" alt="The page in light colors" width="560">

## Recording

Press the red circle at the top to record the screen and sound. It turns into a red square with the time. Press it again to stop.

<img src="images/en/record.png" alt="The window after recording" width="560">

You can then play the video right there. "Save" makes it a file. Closing the window discards the recording.

- Videos are 1280×720 whatever the size and shape of the window. They show the whole case, or only the LCD in the screen-only view and the game view.
- Videos are MP4, or WebM in browsers that cannot record MP4.
- The sound is recorded at the volume you have set. With the sound off, the video is silent.
- Videos can be up to 10 minutes long. Recording stops by itself after that.
- "Send with another app" appears on devices that can hand a video to other apps.

## Using it offline

Once you have opened the site, the emulator is kept in the browser, so it runs without a connection from then on. It is ready when the help (？) says "Works offline too."

- When the URL names a program on another site, a copy of the file is kept (the latest 20) and used when there is no connection. A URL that holds the program itself runs offline even the first time.
- An icon on a phone's Home Screen works the same way. On an iPhone the icon has its own storage, separate from the browser, so open it from the icon once while connected.
- Short URLs and "Share on X" need an Internet connection.
- The browser may delete the files if you do not open the site for a long time. Open it again while connected.

When the emulator is updated, "A new version is ready." appears. "Update" saves the RAM and opens the new version. After "Later", you get the new version once you have closed every page of the site and open it again.

## Language

The page is in Japanese if the language of the browser is Japanese, and in English otherwise. Change it with "言語 / Language" at the top of the help (？). Your choice is used the next time too.

In English, the lettering on the case follows the English version of the machine: BASIC, CALC, MATRIX, STAT and ENG above PF1 to PF5, ANS in place of the カナ (kana) key, and no Japanese lettering.

Only the lettering changes. What a key does depends on the ROM: without one, the ANS key works as the kana key.

## Using your own ROM

Press the ROM button (a chip) at the top and choose the ROM file under "Choose your ROM". The machine starts again with that ROM.

<img src="images/en/rom.png" alt="The dialog that chooses the ROM" width="560">

- You can use the 256KB ROMs of the PC-E500, E550, PC-1480U, PC-1490UII and others, and the 384KB ROMs of the PC-E500S, E650 and U6000. The case stays that of the PC-E500.
- The ROM is saved in the browser on your device and used from then on. It is never sent anywhere.
- Switch with "Start without a ROM" and "Start with the saved ROM". "Delete the saved ROM" removes it from the browser and goes back to running without one.

## What works without a ROM

BASIC programs and machine-code programs (BIN) run. The emulator does these jobs in place of the machine's ROM:

- **BASIC**: entering, editing and running programs, calculation, the screen, graphics, sound and file commands. Double precision works too.
- **Calls from machine code**: the screen, keys, files and so on (IOCS and FCS).
- **Files**: the pocket disk (X:), RAM files (E:) and RAM blocks (S1:).

The following are not available. For those, run the emulator with [your own ROM](#using-your-own-rom).

- The main menu (the MENU key), and the calculator, matrix, statistics and engineering modes
- All reset (to erase RAM, use "Erase RAM and start afresh" in the help (？))
- Printer, serial port and cassette tape
- PASS, TEXT, ARUN, AUTOGOTO, AER, CONSOLE and `MEM$` in BASIC, and the TITLE key

It does not behave exactly as it does with a ROM:

- Results of functions and other calculations may differ from the real machine in the last digit.
- The time BASIC commands and calls from machine code take may differ from the real machine, so games may run at a slightly different speed.
- Machine code that calls addresses inside the ROM instead of the public entries, or reads what is in the ROM, does not work.
- Machine code that adds commands to BASIC does not work.
- Details such as when errors appear may differ from the real machine.

The known differences are listed in [DIFFERENCES_en.md](DIFFERENCES_en.md). When you need exactly the behaviour of the real machine, run the emulator with [your own ROM](#using-your-own-rom).

## Evidence that Sharp's ROM is not used

- BASIC, IOCS and FCS are merely simulated in JavaScript.
- What the ROM does is written in JavaScript in `docs/js/builtin/`. The CPU runs only the machine-code programs you load.
- No disassembly of the genuine ROM was looked at. The genuine ROM was used only to run it in the emulator and compare the screen, the contents of RAM and the timing.
- The font was drawn without using the genuine one.
- The ROM area does not hold the program of the genuine ROM. It holds only the font, the key tables, the device names, the entry addresses and a few short instructions; the rest is computed pseudo-random bytes.
- That is why programs that call addresses inside the ROM directly, or read what is in the ROM, do not run. Functions that were not made, such as the main menu and the calculator, are not there either.
- Neither the repository nor the files served contain the genuine ROM, and the page does not fetch a ROM from anywhere. A ROM is used only when the user chooses their own.

How it was made, what it is based on and what is kept the same are in [ORIGINALITY_en.md](ORIGINALITY_en.md).

## Saving, resetting, starting afresh

- **Saving**: the contents of RAM are saved in the browser automatically, and you continue from there next time. They are kept separately for each ROM. When the emulator is updated, the machine may be reset with the RAM carried over. If the emulator is open in several tabs, you continue from the tab you used last. Nothing is saved while a program from the URL is used.
- **Resetting**: press ⟲ at the top, or the RESET hole on the case. RAM is kept.
- **Starting afresh**: press "Erase RAM and start afresh" at the bottom of the help (？). Everything in RAM, including BASIC programs, is erased. The pocket disk is kept.

## What is where

| Place | Contents |
|---|---|
| `docs/` | The published pages (the source of GitHub Pages) |
| `docs/e500core.js`, `docs/e500core.wasm` | The emulation core (built from `native/`) |
| `docs/sw.js` | The service worker that keeps the files for offline use in the browser (its list is written by `tools/offline.mjs`) |
| `docs/js/builtin/` | The built-in machine that takes the place of a ROM (BASIC and so on) |
| `docs/js/` | Screen, keys, controllers, sound, recording, loading, saving and so on (the role of each file is in [SOURCE.md](SOURCE.md), in Japanese) |
| `native/` | Source of the core (C++) |
| `tests/` | Tests |
| `tools/` | Building the core, the offline list, the README pictures, the comparison with the genuine ROM (`same_bytes.mjs`) |
| `images/` | Pictures for this document (taken by `tools/screenshots.py`) |

## Building and testing

Building the core needs Emscripten.

```sh
tools/build.sh
```

The tests run on Node.js 18 or later. `loader.test.mjs` also uses the games in `pc-e500_games` in the folder next to this one, and skips those checks when it is not there.

```sh
node tests/boot.test.mjs
node tests/builtin.test.mjs
node tests/loader.test.mjs
node tests/disk.test.mjs
node tests/ce140f.test.mjs
node tests/qr.test.mjs
node tests/files.test.mjs
node tests/afterimage.test.mjs
```

The offline test and the saving test (the RAM, the disk and handing over between tabs) need Chrome and [uv](https://docs.astral.sh/uv/).

```sh
uv run --no-project --with playwright python tests/offline_test.py
uv run --no-project --with playwright python tests/saving_test.py
```

After changing anything in `docs/`, make the list of offline files again before publishing. With an old list, people who opened the site before do not get the new version (`files.test.mjs` checks this).

```sh
node tools/offline.mjs
```

To open the page on your own PC, serve `docs/` with a web server (WebAssembly cannot be loaded from `file://`).

```sh
python -m http.server 8000 --directory docs
```

On `localhost` the offline files are not used, so your changes show at once. Other devices cannot open the URL of a page you serve yourself (`localhost` and so on). Short URLs and "Share on X" are for the published site.

This command retakes the pictures in this document. It needs Chrome and [uv](https://docs.astral.sh/uv/), and uses `pc-e500_games` in the folder next to this one for the game pictures.

```sh
uv run --no-project --with playwright --with pillow python tools/screenshots.py
```

## License

GPL-2.0-or-later ([LICENSE](LICENSE)). The core contains code from PockEmul. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for details (in Japanese).
