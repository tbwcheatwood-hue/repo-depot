#!/usr/bin/env bash
set -euo pipefail
root="$(git rev-parse --show-toplevel)"
scratch="$(mktemp -d)"
export HOME="$scratch/home" XDG_DATA_HOME="$scratch/data" XDG_STATE_HOME="$scratch/state"
export REPO_DEPOT_DESKTOP_DIR="$scratch/desktop" PORT="${REPO_DEPOT_TEST_PORT:-43174}"
export GH_CONFIG_DIR="$scratch/gh" REPO_DEPOT_SNAPSHOT="$scratch/no-snapshot.json"
unset GH_TOKEN GITHUB_TOKEN REPO_DEPOT_OWNER REPO_DEPOT_HOST
pidfile="$XDG_STATE_HOME/repo-depot/port-$PORT.pid"
cleanup() {
  if [[ -f "$pidfile" ]]; then kill "$(<"$pidfile")" 2>/dev/null || true; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
mkdir -p "$HOME"
mkdir -p "$HOME/.local/bin"
printf "%s\n" "#!/bin/sh" "exit 1" > "$HOME/.local/bin/gh"
chmod +x "$HOME/.local/bin/gh"
git clone -q --no-local "$root" "$scratch/checkout"
cd "$scratch/checkout"
./install.sh
desktop-file-validate "$REPO_DEPOT_DESKTOP_DIR/Repo Depot.desktop"
test -x "$REPO_DEPOT_DESKTOP_DIR/Repo Depot.desktop"
launcher="$XDG_DATA_HOME/repo-depot/current/launch.sh"
"$launcher" --start-only
pid="$(cat "$pidfile")"
"$launcher" --start-only
test "$pid" = "$(cat "$pidfile")"
url="http://127.0.0.1:$PORT"
curl --fail --silent --show-error "$url/api/health" | grep -F "$(git rev-parse HEAD)"
curl --fail --silent --show-error "$url/" | grep -F 'Repo Depot'
curl --fail --silent --show-error "$url/api/dashboard" | node --input-type=module -e '
import assert from "node:assert/strict";
let json = "";
for await (const chunk of process.stdin) json += chunk;
const payload = JSON.parse(json).github;
assert.equal(payload.source, "offline");
assert.match(payload.setup, /gh auth login/);
'
