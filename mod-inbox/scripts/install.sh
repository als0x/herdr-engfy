#!/usr/bin/env bash
# Install the Inbox mod into herdr-app and add its column (on the right, foldable) to the personal layout `main-inbox`.
#   scripts/install.sh              install / update
#   scripts/install.sh --uninstall  remove the mod and the layout column (config.json is kept)
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
APP="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
LAYOUT="$APP/layouts/main-inbox.json"
MODE="${1:-install}"

edit_layout() { # $1 = add | remove
  [ -f "$LAYOUT" ] || { echo "layout $LAYOUT not found; run: herdr-app do layout.clone '{\"name\":\"main\",\"as\":\"main-inbox\"}'" >&2; return 1; }
  node "$HERE/scripts/layout-edit.js" "$LAYOUT" "$1"
}

if [ "$MODE" = "--uninstall" ]; then
  edit_layout remove || true
  rm -rf "$APP/mods/inbox"
  echo "mod removed (the config in $APP/inbox/ is kept)"
  exit 0
fi

(cd "$HERE" && herdr-app check mod)
mkdir -p "$APP/mods/inbox" "$APP/inbox"
cp "$HERE"/mod/*.js "$HERE"/mod/mod.json "$HERE"/mod/*.svg "$APP/mods/inbox/"
if [ ! -f "$APP/inbox/config.json" ]; then
  cp "$HERE/config.example.json" "$APP/inbox/config.json"
  echo "example config created: $APP/inbox/config.json"
fi
edit_layout add
echo "installed. The mod reloads by itself; the active layout must be main-inbox."
