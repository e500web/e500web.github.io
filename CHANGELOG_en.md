# Changelog

[日本語](CHANGELOG.md)

The site (<https://e500web.github.io/>) updates as soon as a change goes in. There are no version numbers; changes are grouped by date. "Without a ROM" means running without a genuine ROM.

## 2027-01-02

### Changed

- The PC's Shift on its own holds the machine's SHIFT while it is down, so games can use SHIFT as a button. Typing is unchanged.
- SHIFT and CTRL on the screen come up when you let go after a long press, or when another key was pressed while they were held. A short press still keeps them down until the next key.

### Fixed

- Music in games that set the fast timer to 4 ms played four times too slow.

## 2026-12-30

### Added

- A .e500 file (machine-code area and BASIC program) saved with "Save state" in the PC version (Windows, Ubuntu) can be loaded with LOAD, by drag and drop, or from a URL ([Loading a program](README_en.md#loading-a-program)).

## 2026-12-23

### Fixed

- When the page was opened again in another tab, the old tab could go back to an older state or not save what was typed.
- Without a ROM: in `RADIAN`, `COS(PI/2)` and `SIN PI` give 0 and `TAN(PI/2)` gives an error.
- Without a ROM: a negative `RND`, typing `INPUT$` at a number `INPUT`, `POL` of very small values and `ON` targets in rewritten lines now behave as on the real machine.
- Without a ROM: `SET "P"` works on files open on X: (E: refuses, as on the real machine).
- Without a ROM: a warm reset no longer clears variables (`DEFDBL` goes back to the default).
- Without a ROM: after power off with the OFF key, reopening the page and pressing ON now works as usual.
- Without a ROM: saving while a machine-code call waits for keys, or after power off, could restore wrongly when the page was opened again.

## 2026-12-22

### Changed

- Without a ROM: `LINE`, `PSET` and `GPRINT` draw like the real machine and at its speed (patterned lines, boxes, fills and more).
- The README gives more evidence that Sharp's ROM is not used ([Evidence that Sharp's ROM is not used](README_en.md#evidence-that-sharps-rom-is-not-used)).

### Fixed

- Files that do not fit in RAM or cannot be read are reported.
- Without a ROM: very small numbers in `ROT`, broken program lines and similar cases no longer stop the machine.
- Without a ROM: `RESUME`, `PRINT USING` with `INPUT$`, and `KEY` with `CHR$ 255` are fixed.
- Pocket disk: a file opened for `OUTPUT` keeps its old contents until `CLOSE`, and nothing is saved in the middle of a `LOAD`.
- The notice of a new version also shows in other tabs.

## 2026-12-21

- First version.
