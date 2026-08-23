#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: $0 ASTRO_PROJECT [--sync|--check] [--skip-build]" >&2
  exit 2
}

[[ $# -ge 1 && $# -le 3 ]] || usage
host_input="$1"
mode="${2:---sync}"
build_mode="${3:-}"
[[ "$mode" == "--sync" || "$mode" == "--check" ]] || usage
[[ -z "$build_mode" || "$build_mode" == "--skip-build" ]] || usage

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[[ -d "$host_input" ]] || { echo "Astro project does not exist: $host_input" >&2; exit 1; }
host="$(cd "$host_input" && pwd)"
[[ "$host" != "$root" ]] || { echo "Refusing to sync the project into itself." >&2; exit 1; }
[[ -f "$host/package.json" ]] || { echo "Missing package.json in Astro project." >&2; exit 1; }
[[ -d "$host/src/pages" ]] || { echo "Missing src/pages in Astro project." >&2; exit 1; }
[[ -f "$host/src/pages/room-signal.astro" ]] || {
  echo "The host must own src/pages/room-signal.astro before syncing." >&2
  exit 1
}

node --input-type=module - "$root/package.json" "$host/package.json" <<'NODE'
import { readFile } from "node:fs/promises";

const [, , sourcePath, hostPath] = process.argv;
const source = JSON.parse(await readFile(sourcePath, "utf8"));
const host = JSON.parse(await readFile(hostPath, "utf8"));
const available = { ...host.dependencies, ...host.devDependencies };
const required = [
  "@astrojs/react",
  "@stylexjs/stylex",
  "@stylexjs/unplugin",
  "panzoom",
  "react",
  "react-dom",
];
const missing = required.filter((name) => !available[name]);
if (missing.length) {
  console.error(`The Astro host is missing Room / Signal dependencies: ${missing.join(", ")}`);
  process.exit(1);
}
for (const name of required) {
  if (!source.dependencies?.[name] && !source.devDependencies?.[name]) {
    console.error(`Room / Signal no longer declares expected dependency: ${name}`);
    process.exit(1);
  }
}
NODE

component_source="$root/src/components/room-simulator"
component_target="$host/src/components/room-simulator"
asset_source="$root/public/room-simulator"
asset_target="$host/public/room-simulator"

check_tree() {
  local source="$1"
  local target="$2"
  local label="$3"
  local changes
  changes="$(diff -qr "$source" "$target" 2>/dev/null || true)"
  if [[ -n "$changes" ]]; then
    echo "$label differs:" >&2
    echo "$changes" >&2
    return 1
  fi
}

check_file() {
  local source="$1"
  local target="$2"
  local label="$3"
  if [[ ! -f "$target" ]] || ! cmp -s "$source" "$target"; then
    echo "$label differs: $target" >&2
    return 1
  fi
}

if [[ "$mode" == "--check" ]]; then
  drift=0
  check_tree "$component_source" "$component_target" "Components" || drift=1
  check_tree "$asset_source" "$asset_target" "Runtime assets" || drift=1
  check_file "$root/src/content/room-simulator-help.mdx" \
    "$host/src/content/room-simulator-help.mdx" "Help content" || drift=1
  check_file "$root/src/styles/room-simulator.css" \
    "$host/src/styles/room-simulator.css" "Simulator stylesheet" || drift=1
  check_file "$root/public/room-signal-social.png" \
    "$host/public/images/room-signal-social.png" "Social image" || drift=1
  if [[ "$drift" -ne 0 ]]; then
    echo "Astro host is not synchronized." >&2
    exit 1
  fi
  echo "Astro host is synchronized."
  exit 0
fi

mkdir -p "$component_target" "$asset_target" "$host/src/content" \
  "$host/src/styles" "$host/public/images"
rsync -a --delete "$component_source/" "$component_target/"
rsync -a --delete "$asset_source/" "$asset_target/"
install -m 0644 "$root/src/content/room-simulator-help.mdx" \
  "$host/src/content/room-simulator-help.mdx"
install -m 0644 "$root/src/styles/room-simulator.css" \
  "$host/src/styles/room-simulator.css"
install -m 0644 "$root/public/room-signal-social.png" \
  "$host/public/images/room-signal-social.png"

"$0" "$host" --check --skip-build

if [[ "$build_mode" != "--skip-build" ]]; then
  (cd "$host" && npm run build)
fi

echo "Synchronized Room / Signal into Astro host: $host"
