#!/usr/bin/env bash

set -euo pipefail
cd "$(dirname "$0")/.."

rm -rf build dist
mkdir -p build dist

node --check content.js
node --check audio-worklet.js

cargo build \
  --locked \
  --manifest-path rust/Cargo.toml \
  --config rust/.cargo/config.toml \
  --release \
  --target wasm32-unknown-emscripten

em++ rust/target/wasm32-unknown-emscripten/release/librubberband_yt_bridge.a \
  -O3 \
  --no-entry \
  -sWASM=1 \
  -sMODULARIZE=1 \
  -sSINGLE_FILE=1 \
  -sENVIRONMENT=web \
  -sAUTO_JS_LIBRARIES=0 \
  -sFILESYSTEM=0 \
  -sASSERTIONS=0 \
  -sDYNAMIC_EXECUTION=0 \
  -sERROR_ON_UNDEFINED_SYMBOLS=1 \
  -sALLOW_MEMORY_GROWTH=1 \
  -sEXPORT_NAME=createRubberBand \
  -sEXPORTED_RUNTIME_METHODS=HEAPF32 \
  -sEXPORTED_FUNCTIONS=_rb_create,_rb_destroy,_rb_reset,_rb_set_rate,_rb_preferred_start_pad,_rb_start_delay,_rb_input,_rb_output,_rb_process,_rb_available,_rb_retrieve \
  -o build/rubberband.glue.js

{
  cat build/rubberband.glue.js
  printf '\n'
  cat audio-worklet.js
} > dist/audio-worklet.js

cp manifest.json dist/manifest.json
cp content.js dist/content.js
cp -r icons dist/icons
cp LICENSE.md dist/LICENSE.md

echo "wrote dist/"
