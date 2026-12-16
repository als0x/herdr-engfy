#!/usr/bin/env bash
# Install the Inbox mod into herdr-app and add its block to the personal layout `main-inbox`.
#   scripts/install.sh              install / update
#   scripts/install.sh --uninstall  remove the mod and the layout block (config.json is kept)
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
APP="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
LAYOUT="$APP/layouts/main-inbox.json"
MODE="${1:-install}"

edit_layout() { # $1 = add | remove
  [ -f "$LAYOUT" ] || { echo "layout $LAYOUT tidak ada; jalankan: herdr-app do layout.clone '{\"name\":\"main\",\"as\":\"main-inbox\"}'" >&2; return 1; }
  node - "$LAYOUT" "$1" <<'JS'
const fs = require("fs");
const [file, action] = process.argv.slice(2);
const layout = JSON.parse(fs.readFileSync(file, "utf8"));
const find = (n, id) => n && (n.id === id ? n : (n.children || []).map((c) => find(c, id)).find(Boolean));
const col = find(layout, "sidebar-lists");
if (!col) { console.error("sidebar-lists tidak ditemukan di layout"); process.exit(1); }
const has = col.children.some((c) => c.id === "inbox");
if (action === "add" && !has) {
  col.children.push({ id: "inbox", type: "block", content: { mod: "inbox" }, size: { weight: 1 }, min: 120 });
} else if (action === "remove" && has) {
  col.children = col.children.filter((c) => c.id !== "inbox");
} else {
  console.log("layout: tidak ada perubahan");
  process.exit(0);
}
fs.writeFileSync(file, JSON.stringify(layout, null, 2) + "\n");
console.log("layout: " + (action === "add" ? "blok inbox ditambahkan" : "blok inbox dihapus"));
JS
}

if [ "$MODE" = "--uninstall" ]; then
  edit_layout remove || true
  rm -rf "$APP/mods/inbox"
  echo "mod dihapus (config di $APP/inbox/ dibiarkan)"
  exit 0
fi

(cd "$HERE" && herdr-app check mod)
mkdir -p "$APP/mods/inbox" "$APP/inbox"
cp "$HERE"/mod/*.js "$HERE"/mod/mod.json "$HERE"/mod/*.svg "$APP/mods/inbox/"
if [ ! -f "$APP/inbox/config.json" ]; then
  cp "$HERE/config.example.json" "$APP/inbox/config.json"
  echo "config contoh dibuat: $APP/inbox/config.json"
fi
edit_layout add
echo "terpasang. mod ter-reload otomatis; layout aktif harus main-inbox."
