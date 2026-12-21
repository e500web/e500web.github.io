# Evidence that Sharp's ROM is not used

[← README](README_en.md) ｜ [日本語](ORIGINALITY.md)

When it runs without a ROM, PokeComE500Web uses neither the program nor the font of the genuine ROM. This page says how it was made and what is kept the same as the genuine machine.

## How it works

- BASIC, IOCS and FCS are merely simulated in JavaScript.
- What the ROM does (BASIC, the screen, keys, sound, IOCS, FCS, files) is written in JavaScript in `docs/js/builtin/`. It does not run ROM instructions; it does the work itself.
- The CPU (the wasm core) runs only the machine-code programs the user loads, and a few short instruction sequences (18 bytes) that let time pass.
- When a machine-code program calls a ROM entry, the CPU stops there, and JavaScript does the work and returns.
- The ROM area (C0000h–FFFFFh) is built in the page by `docs/js/builtin/image.js`. It holds only the following; the rest is filled with computed pseudo-random bytes.

| What | Contents |
|---|---|
| Font | The shapes of the characters, drawn without using the genuine font |
| Key tables | The key wiring and the codes keys give |
| Device headers | IOCS device numbers, attributes and names (`SCRN:`, `KYBD:` and so on) |
| Short instruction sequences | `JR` and `NOP` to let time pass, `RETF`, `RETI` and the like to return |
| Entry addresses | The interrupt and reset addresses, and the entries machine code calls |

- The repository holds no ROM file at all. The page uses a ROM only when the user chooses their own.

## How it was made, and what it is based on

- No disassembly of the genuine ROM was looked at. The genuine ROM was not disassembled, and the instructions in it were not traced.
- The genuine ROM was used only to run it in the emulator and compare the screen, the contents of RAM and the timing with the built-in machine after the same operations. The results were used only to make the behaviour match.
- How the BASIC commands and functions work, how the machine is operated, and most of the conventions, such as command numbers, arguments and data formats, are in these published documents:
  - Sharp, *Pocket Computer PC-E500 / PC-E550 BASIC Reference Manual* (『BASIC リファレンスマニュアル』, Japanese)
  - Sharp, *Pocket Computer PC-E500 / PC-E550 Operation Manual* (『取扱説明書』, Japanese)
  - Sharp, *PC-E500 Technical Reference Manual*
  - 『「PC-E650・PC-U6000」活用研究』 (I/O editorial department, Kohgakusha, 1995)
- Finer behaviour not covered there was matched by running the genuine ROM and watching it from outside.
- The font was drawn on a 5×7 dot grid without using the genuine one.

## What is kept the same

So that existing programs run, the following match the genuine machine:

| Kept the same | Why |
|---|---|
| Command names and intermediate code | They define the form of a program |
| Error numbers and messages | They appear on the screen and can be read with `ERN` |
| Key codes, `INKEY$` values | Games tell keys apart by them |
| IOCS and FCS numbers, arguments and results | Machine-code programs use them |
| RAM layout, block format, start-up values | BASIC and machine-code programs read and write them directly |
| Public entry addresses (FFFD8h, FFFE4h, FFFE8h and others) | Machine-code programs call them |
| Device header format and names | Machine-code programs search for devices |
| Version number (7.2) | Programs tell models apart by it. The mark `C`, for "not genuine", follows it |
| Digits and rounding of numbers, timing of BASIC statements and IOCS | Results and game speed come out the same |
