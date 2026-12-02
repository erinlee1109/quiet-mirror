#!/usr/bin/env bash
# Downloads the face-tracking library and model into ./vendor so the mirror
# works without internet (handy on exhibition Wi-Fi). Commit ./vendor afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."
V=0.10.14
CDN="https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${V}"
mkdir -p vendor
curl -fL "${CDN}/vision_bundle.mjs" -o vendor/vision_bundle.mjs
for f in vision_wasm_internal.js vision_wasm_internal.wasm vision_wasm_nosimd_internal.js vision_wasm_nosimd_internal.wasm; do
  curl -fL "${CDN}/wasm/${f}" -o "vendor/${f}"
done
curl -fL "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task" -o vendor/face_landmarker.task
echo "Done. vendor/ now holds everything; the app will use it automatically."
