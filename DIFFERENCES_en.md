# Differences from running with a ROM

[← README](README_en.md) ｜ [日本語](DIFFERENCES.md)

Without a ROM (the built-in machine), the emulator does not behave exactly as it does with a ROM. This page lists the differences that are known. They were found by running the genuine ROM 7.2 in the same emulator and doing the same things (2026-12-21).

When you need exactly the behaviour of the real machine, run the emulator with [your own ROM](README_en.md#using-your-own-rom).

## Not available

- The main menu (the MENU key). The machine starts straight in BASIC.
- The calculator, matrix, statistics and engineering modes
- All reset. To erase RAM, use "Erase RAM and start afresh" in the help (？).
- Printer (including the plotter commands), serial port (`COM:`, `OPEN$`) and cassette tape (`CSAVE`, `CLOAD`)
- PASS, TEXT, ARUN, AUTOGOTO, AER, CONSOLE and `MEM$` in BASIC, and the TITLE key
- Opening devices such as `SCRN:` and `KYBD:` as files

## Calculation

- Numbers are calculated with the same number of digits as the real machine, with the same truncation and rounding. All the expressions and functions compared (about 500) gave the same results.
- The calculation itself is done differently, though, so results of functions and the like may differ from the real machine in the last digit.

## Timing

- The time BASIC commands and calls from machine code take is matched to times measured on the real machine, but it is not the same. Games may run at a slightly different speed.
  - Example: drawing a line with `LINE` after `WAIT 200` took about 25% longer than on the real machine.
- When a program ends, or at `INPUT`, the prompt and the cursor may appear after a different time.
- Keys typed while a program is running may be handled differently from the real machine.

## BASIC

| Case | Real machine (ROM) | Without a ROM |
|---|---|---|
| `KEY 0` combined with `INKEY$` | — | `INKEY$` may give a different value |
| `RENUM` when a line compares with `ERL` | Syntax error | Renumbers (or gives Undefined line) |
| Unusual forms such as `GOSUB *LABEL,:` | Runs | Syntax error |
| Pressing a function key (SIN and so on) right after an answer is shown | May enter the function name and wait | May calculate at once |
| Pressing a function key after typing a number | `SIN  +3` | `SIN +3` (only the number of spaces differs) |
| After pressing FSE in the list in PRO mode | `>` appears | `>` does not appear |

## Files

- When a new file is created on `S1:`, the real machine gives Disk full while the variable area holds the free space. Without a ROM, the file is created.
- When `E:` becomes full, what is written up to that point differs from the real machine.
- Calls from machine code that handle file names with a device name such as `SCRN:` return an error.

## Machine-code programs

- Programs that use the public entries (IOCS at FFFE8h, FCS at FFFE4h and so on) run.
- Programs that call addresses inside the ROM directly, or read what is in the ROM, do not run. The addresses and contents of the program inside the ROM are not those of the real machine.
- Machine-code programs that add commands to BASIC (such as SWEEPER, which uses `RESERVED` keywords) do not run. How added commands are connected to BASIC is not described in published materials.
- Of 120 machine-code programs that are actually distributed, run for 3 seconds and compared, 111 showed the same screen. The other 9 are mainly tools that read or call into the ROM, and programs whose screen was shifted by random numbers or timing.
