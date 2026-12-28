#!/bin/zsh
# Builds Capiz into ../build. Everything (caches, temp files) stays inside this repository.
#
#   build/Capiz.app      release: no dev harness, no test switches, no read-only guard, dev pages and docs left
#                                out; refuses to start when a CAPIZ_* or HS_LIVE* variable is set.
#   build/dev/Capiz.app  dev (-DHS_DEV, bundle id app.capiz.mac.dev, shown as "Capiz Dev"):
#                                the harness (CAPIZ_DEV=1), CAPIZ_DATA / _WEB_ROOT / _INSPECT,
#                                HERMES_HOME and the live read-only guard (HS_LIVE_READONLY=1). Tests launch this one.
#   build/try/Capiz Dev Build.app  try: a copy to try things in by hand, next to the everyday app (a dev build, bundle id
#                                app.capiz.mac.try). Its icon and its window say DEV. Its data and its own empty Hermes home are in data/try, so it
#                                starts without Hermes and never touches the real one. Made only when asked for by name.
#   build/chat-try/Capiz Chat Test.app  chat-try: the same for the section "Chat" (app.capiz.mac.chat-try, data in data/chat-try).
#
# All are signed with Hardened Runtime (codesign -o runtime) and the entitlements in Resources/Capiz.entitlements
# (microphone only), verified with `codesign --verify --strict --deep`, and carry a SHA-256 manifest of their own Web
# folder compiled into the binary (WebIntegrity). Ad-hoc signature unless HS_SIGN_IDENTITY names a local identity.
#
#   ./build.sh [release|debug]   optimisation for both bundles (default release)
#   HS_BUILD_ONLY=release|dev|try|chat-try  build just one bundle (default: release and dev)
#   HS_BUILD_OUT=<dir>           build into another folder inside this repository (a unit's WIP copy)
#   HS_DATA_DIR=<dir>            the data folder written into the release app (default empty = the standard place,
#                                Application Support)
#   HS_DEV_DATA_DIR=<dir>        the same for the dev app (default data/dev in this repository; never the release one)
#   HS_TRY_DATA_DIR=<dir>        the same for the copy to try things in (default data/try in this repository)
#   HS_TRY_FRESH=1               only try: this copy behaves as on a Mac without the oMLX app, so the whole set-up can be tried next to it
set -euo pipefail
HERE="${0:A:h}"
source "$HERE/../tools/env.sh"
CONFIG="${1:-release}"                     # release | debug
OUT="${HS_BUILD_OUT:-$HS_ROOT/build}"
OUT="${OUT:A}"
[[ "$OUT" == "$HS_ROOT" || "$OUT" == "$HS_ROOT"/* ]] || { echo "✗ HS_BUILD_OUT must be inside $HS_ROOT"; exit 1; }
DATA_DIR="${HS_DATA_DIR-}"
ONLY="${HS_BUILD_ONLY:-}"
ENTITLEMENTS="$HERE/Resources/Capiz.entitlements"
SIGN_ID="${HS_SIGN_IDENTITY:--}"
mkdir -p "$OUT" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH" "$HS_ROOT/.cache/build"

sdk="$(xcrun --show-sdk-version 2>/dev/null || true)"
[[ "$sdk" == <26->(|.*) ]] || { echo "✗ Capiz needs Apple's Command Line Tools with the macOS 26 SDK or newer (found: ${sdk:-none}). Install them with: xcode-select --install"; exit 1; }

# --- supply chain checks (sec-build-6, sec-build-12) -------------------------------------------------------------
links=(${(f)"$(find "$HERE/Web" -type l 2>/dev/null)"})
(( ${#links} == 0 )) || { echo "✗ symlinks in Web/ (they would be followed out of the bundle): ${links[*]}"; exit 1; }
( cd "$HERE/Web/lib/vendor" && shasum -a 256 -s -c "$HERE/Resources/vendor.sha256" ) \
  || { echo "✗ vendored library hashes differ from Resources/vendor.sha256"; exit 1; }
# shasum looks only at the files in the list: one that somebody added would go into the app unchecked. (README.md is not in the list.)
extra="$(cd "$HERE/Web/lib/vendor" && find . -type f ! -path ./README.md ! -name .DS_Store | cut -c3- | LC_ALL=C sort \
  | LC_ALL=C comm -23 - <(cut -c67- "$HERE/Resources/vendor.sha256" | LC_ALL=C sort))"
[[ -z "$extra" ]] || { echo "✗ files in Web/lib/vendor that are not in Resources/vendor.sha256: ${extra//$'\n'/, }"; exit 1; }
# sec-fix4 (rck3-3): the approval card's look-alike table (Web/lib/unicode-lookalikes.mjs) is generated from this Mac's
# Unicode data (ICU confusables + compatibility forms, tools/unicode-lookalikes.swift); the build stops when it is stale.
lookalike_gen="$TMPDIR/hs-unicode-lookalikes"
swiftc -O -module-cache-path "$CLANG_MODULE_CACHE_PATH" "$HS_ROOT/tools/unicode-lookalikes.swift" -o "$lookalike_gen" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" || true
[[ -x "$lookalike_gen" ]] || { echo "✗ could not build tools/unicode-lookalikes.swift"; exit 1; }
"$lookalike_gen" --check "$HERE/Web/lib/unicode-lookalikes.mjs" || exit 1
{ echo "built $(date -u +%Y-%m-%dT%H:%M:%SZ) config=$CONFIG"; swiftc --version 2>&1; echo "sdk: $(xcrun --show-sdk-path 2>/dev/null || echo '?')"; } \
  > "$HS_ROOT/.cache/build/build-info.txt" 2>&1 || true

build_one() {
  local kind="$1"                          # release | dev | try | chat-try
  local app bundle_id display icon=AppIcon.icns defines=() excludes=()
  # The developer copies never share the release app's folder, nor each other's.
  local data_dir="$DATA_DIR"
  [[ "$kind" == dev ]] && data_dir="${HS_DEV_DATA_DIR:-$HS_ROOT/data/dev}"
  [[ "$kind" == try ]] && data_dir="${HS_TRY_DATA_DIR:-$HS_ROOT/data/try}"
  [[ "$kind" == chat-try ]] && data_dir="$HS_ROOT/data/chat-try"
  if [[ "$kind" == release ]]; then
    app="$OUT/Capiz.app"; bundle_id="app.capiz.mac"; display="Capiz"
    # sec-build-5: ship only runtime files (no self-test page, internal docs or dev-only pages).
    excludes=(--exclude '/native/selftest.html' --exclude '*.md' --exclude '/studio/pages/_kit/' --exclude '/studio/pages/_host/')
  elif [[ "$kind" == try ]]; then
    app="$OUT/try/Capiz Dev Build.app"; bundle_id="app.capiz.mac.try"; display="Capiz Dev Build"; defines=(-DHS_DEV); icon=AppIcon-dev.icns
  elif [[ "$kind" == chat-try ]]; then
    app="$OUT/chat-try/Capiz Chat Test.app"; bundle_id="app.capiz.mac.chat-try"; display="Capiz Chat Test"; defines=(-DHS_DEV)
  else
    app="$OUT/dev/Capiz.app"; bundle_id="app.capiz.mac.dev"; display="Capiz Dev"; defines=(-DHS_DEV)
  fi
  local flags=(-target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5
               -framework AppKit -framework WebKit -framework UserNotifications -framework Carbon
               -framework ScreenCaptureKit -framework UniformTypeIdentifiers -framework CryptoKit -framework Security
               -framework Metal -framework QuartzCore)
  if [[ "$CONFIG" == "debug" ]]; then flags+=(-Onone -g -DDEBUG); else flags+=(-O -whole-module-optimization); fi
  flags+=($defines)

  echo "→ [$kind] assembling bundle"
  mkdir -p "${app:h}"
  rm -rf "$app.tmp"; mkdir -p "$app.tmp/Contents/MacOS" "$app.tmp/Contents/Resources"
  rsync -a --delete --exclude '.DS_Store' $excludes "$HERE/Web/" "$app.tmp/Contents/Resources/Web/"
  [[ -f "$HERE/Resources/$icon" ]] && cp "$HERE/Resources/$icon" "$app.tmp/Contents/Resources/AppIcon.icns"
  cp "$HERE/../LICENSES.md" "$app.tmp/Contents/Resources/" || { echo "✗ LICENSES.md is missing: the app must carry its notices"; exit 1; }
  sed -e "s#<string>app.capiz.mac</string>#<string>${bundle_id}</string>#" \
      -e "s#<key>CFBundleDisplayName</key><string>Capiz</string>#<key>CFBundleDisplayName</key><string>${display}</string>#" \
      "$HERE/Resources/Info.plist" > "$app.tmp/Contents/Info.plist"
  # Not with sed: a path may contain & or #, which mean something there.
  plutil -replace HSDataDirectory -string "$data_dir" "$app.tmp/Contents/Info.plist" || { echo "✗ could not write the data folder ($kind)"; exit 1; }
  if [[ "$kind" == *try ]]; then
    # Its own empty Hermes home, also after a double click. Without it a dev build refuses to start (LaunchChecks).
    local home="${data_dir:A}/hermes-home"
    mkdir -p "$home"; chmod 700 "${data_dir:A}" "$home"
    plutil -replace CFBundleName -string "$display" "$app.tmp/Contents/Info.plist"
    plutil -insert LSEnvironment -dictionary "$app.tmp/Contents/Info.plist"
    plutil -insert LSEnvironment.HERMES_HOME -string "$home" "$app.tmp/Contents/Info.plist"
    if [[ "$kind" == try && "${HS_TRY_FRESH:-}" == 1 ]]; then plutil -insert LSEnvironment.CAPIZ_NO_OMLX_APP -string 1 "$app.tmp/Contents/Info.plist"; fi
  fi
  printf 'APPL????' > "$app.tmp/Contents/PkgInfo"

  # sec-local-8: the SHA-256 of every file in this bundle's Web folder, compiled into the binary.
  local gen="$TMPDIR/hs-build-$kind"; mkdir -p "$gen"
  {
    echo "// Generated by build.sh ($kind). Do not edit: WebIntegrity checks every served file against this list."
    echo "enum WebManifest {"
    echo "    static let files: [String: String] = ["
    ( cd "$app.tmp/Contents/Resources/Web" && find . -type f -print0 | sort -z | xargs -0 shasum -a 256 ) \
      | awk '{ hash=$1; $1=""; path=substr($0, 2); sub(/^\.\//, "", path); gsub(/\\/, "\\\\", path); gsub(/"/, "\\\"", path); printf "        \"%s\": \"%s\",\n", path, hash }'
    echo "    ]"
    echo "}"
  } > "$gen/WebManifest.swift"

  # The startup opening's shader, compiled into the binary as text: never read from the bundle.
  zsh "$HERE/../tools/opening-source.sh" "$HERE/Resources/Opening.metal" > "$gen/OpeningSource.swift" || exit 1

  echo "→ [$kind] compiling ($CONFIG)"
  swiftc "${flags[@]}" "$HERE"/Sources/App/*.swift "$gen/WebManifest.swift" "$gen/OpeningSource.swift" -o "$app.tmp/Contents/MacOS/Capiz" 2>&1 \
    | grep -v "search path '/Library/Developer/CommandLineTools" || true
  [[ -x "$app.tmp/Contents/MacOS/Capiz" ]] || { echo "✗ compile failed ($kind)"; exit 1; }
  [[ "$kind" == release && "$CONFIG" != debug ]] && strip -x "$app.tmp/Contents/MacOS/Capiz"

  echo "→ [$kind] signing (Hardened Runtime, ${SIGN_ID/#-/ad-hoc})"
  codesign --force --options runtime --entitlements "$ENTITLEMENTS" --sign "$SIGN_ID" --timestamp=none "$app.tmp" >/dev/null
  codesign --verify --strict --deep "$app.tmp" || { echo "✗ signature does not verify ($kind)"; exit 1; }
  local sig; sig="$(codesign -dvv "$app.tmp" 2>&1)"
  [[ "$sig" == *"flags="*"runtime"* ]] || { echo "✗ Hardened Runtime flag missing ($kind)"; exit 1; }
  rm -rf "$app"; mv "$app.tmp" "$app"
  echo "✓ built $app (data folder: ${data_dir:-Application Support/Capiz})"
}

[[ -z "$ONLY" || "$ONLY" == release ]] && build_one release
[[ -z "$ONLY" || "$ONLY" == dev ]] && build_one dev
[[ "$ONLY" == try || "$ONLY" == chat-try ]] && build_one "$ONLY"
exit 0
