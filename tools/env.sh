# Source this (zsh) before building. Keeps every compiler/package cache inside this repository, in .cache/.
export HS_ROOT="${${(%):-%x}:A:h:h}"
export TMPDIR="$HS_ROOT/.cache/tmp/"
export TMPPREFIX="$HS_ROOT/.cache/tmp/zsh"   # here-documents of zsh
export CLANG_MODULE_CACHE_PATH="$HS_ROOT/.cache/clang-modules"
export SWIFTPM_FLAGS=(--cache-path "$HS_ROOT/.cache/swiftpm/cache" --config-path "$HS_ROOT/.cache/swiftpm/config" --security-path "$HS_ROOT/.cache/swiftpm/security" --manifest-cache local)
export npm_config_cache="$HS_ROOT/.cache/npm"
export npm_config_update_notifier=false
export NEXT_TELEMETRY_DISABLED=1
