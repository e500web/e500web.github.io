#!/usr/bin/env bash
# Builds the emulation core (native/*.cpp) into docs/e500core.js + docs/e500core.wasm.
# Needs Emscripten (emsdk). Run from anywhere: tools/build.sh
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
if ! command -v emcc >/dev/null 2>&1; then
  if [ -f "$HOME/emsdk/emsdk_env.sh" ]; then source "$HOME/emsdk/emsdk_env.sh" >/dev/null 2>&1; fi
fi
command -v emcc >/dev/null 2>&1 || { echo "emcc not found: install emsdk (https://emscripten.org)" >&2; exit 1; }

exports='_malloc,_free,_e500_create_config,_e500_destroy,_e500_reset,_e500_run,_e500_key,_e500_release_keys,'
exports+='_e500_pixels,_e500_pixels_duty,_e500_pixels_scan,_e500_reg,_e500_status,_e500_symbols,_e500_peek,_e500_dump,'
exports+='_e500_write,_e500_imem,_e500_write_imem,_e500_cycles,_e500_capacity,_e500_memory,_e500_audio,'
exports+='_e500_state_size,_e500_save,_e500_save_open,_e500_load,_e500_can_save,_e500_can_load,_e500_disk_mount,_e500_disk_status,_e500_disk_trace,'
exports+='_e500_view,_e500_lcd_put,_e500_lcd_command,_e500_power,_e500_set_reg,_e500_debug_breakpoints,_e500_debug_run'

out="$here/docs"
em++ -O3 -std=c++20 -flto -fwasm-exceptions \
  "$here"/native/sc62015.cpp "$here"/native/machine.cpp "$here"/native/ce140f.cpp "$here"/native/ce126p.cpp "$here"/native/web_api.cpp \
  -o "$out/e500core.js" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createE500 -sENVIRONMENT=web,worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=33554432 -sFILESYSTEM=1 -fwasm-exceptions \
  -sEXPORTED_FUNCTIONS="$exports" -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16,HEAPU32,FS,stringToUTF8,lengthBytesUTF8
ls -l "$out/e500core.js" "$out/e500core.wasm"
