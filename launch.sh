#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd -P)"
install_base="$(cd "$root/../.." && pwd -P)"
state="${XDG_STATE_HOME:-$HOME/.local/state}/repo-depot"
port="${PORT:-4174}"
url="http://127.0.0.1:$port"
export PATH="$HOME/.local/bin:$PATH"
export REPO_DEPOT_SNAPSHOT="${REPO_DEPOT_SNAPSHOT:-$install_base/data/snapshot.json}"
revision="$(<"$root/VERSION")"
mkdir -p -m 700 "$state"

fail() {
  printf '%s\n' "$*" >&2
  if [[ "${1:-}" != '' ]] && command -v notify-send >/dev/null && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    notify-send 'Repo Depot' "$*" || true
  fi
  exit 1
}

# Serialize launch attempts for this port and keep the lock out of child processes.
exec 9>"$state/port-$port.lock"
flock 9
pid_file="$state/port-$port.pid"
health() { curl -fsS --max-time 1 "$url/api/health" 2>/dev/null || true; }
matches_version() { [[ "$1" == *'"app":"repo-depot"'* && "$1" == *\"revision\":\""$revision"\"* ]]; }

running="$(health)"
if [[ -n "$running" ]] && ! matches_version "$running"; then
  if [[ "$running" != *'"app":"repo-depot"'* || ! -r "$pid_file" ]]; then
    fail "Port $port is already in use. Close the other server and start Repo Depot again."
  fi
  pid="$(<"$pid_file")"
  if [[ ! "$pid" =~ ^[0-9]+$ ]] || ! mapfile -d '' -t command_line <"/proc/$pid/cmdline" ||
     [[ "${command_line[1]:-}" != "$install_base"/releases/*/server.mjs ]]; then
    fail "An unmanaged server is using port $port. Close it before starting Repo Depot."
  fi
  kill "$pid"
  for attempt in {1..20}; do
    [[ -z "$(health)" ]] && break
    sleep .2
  done
fi

if ! matches_version "$(health)"; then
  nohup setsid "$root/start.sh" </dev/null >"$state/port-$port.log" 2>&1 9>&- &
  printf '%s\n' "$!" >"$pid_file"
  for attempt in {1..30}; do
    matches_version "$(health)" && break
    sleep .2
  done
  matches_version "$(health)" || fail "Repo Depot did not start. Check $state/port-$port.log."
fi

flock -u 9
if [[ "${1:-}" != '--start-only' ]]; then
  exec xdg-open "$url/"
fi
printf 'Repo Depot %s is running at %s/\n' "$revision" "$url"
