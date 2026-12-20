# Third-party source notices

## エミュレーションのコア（`native/`）

`native/` のファイルは、PC-E500 エミュレータ（Windows・Linux 版）の `src/native` をコピーしたものです。Web 版で足したものは `native/web_api.cpp` だけです。

コアには PockEmul のコードが含まれています。

- Repository: https://github.com/matsumo/PockEmul
- Revision: 898c891abb25da94df8951f13a9fc4a0b986c69d
- SC62015 CPU copyright: Copyright (C) Matsumo 1998,1999
- License: GNU General Public License, version 2; see `third_party/pockemul/COPYING` (also copied to `LICENSE`).

`native/sc62015.cpp` などのコメントにある `../../third_party/pockemul/COPYING` は、元のリポジトリでの位置です。このリポジトリでは `third_party/pockemul/COPYING` にあります。

## WebAssembly のビルド

`docs/e500core.js` と `docs/e500core.wasm` は Emscripten（https://emscripten.org、MIT / University of Illinois/NCSA Open Source License）でビルドしたもので、Emscripten のランタイムと libc++・libc++abi（Apache License v2.0 with LLVM Exceptions）・musl libc（MIT）の一部を含みます。

## 純正の ROM と商標

PC-E500 シリーズの純正の ROM はシャープ株式会社の著作物で、このリポジトリには含まれていません。利用者が自分の ROM を選んだときは、その利用者のブラウザの中だけに保存し、どこにも送りません。SHARP、PC-E500、CE-140F は各社の商標です。このプロジェクトはシャープ株式会社とは関係がありません。
