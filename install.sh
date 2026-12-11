#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd -P)"
data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
base="$data_home/repo-depot"
desktop="${REPO_DEPOT_DESKTOP_DIR:-$(xdg-user-dir DESKTOP)}"
if [[ -z "$desktop" || "$desktop" == "$HOME" ]]; then desktop="$HOME/Desktop"; fi
if [[ "$base" != /* || "$desktop" != /* ]]; then
  printf 'Use absolute paths for the install and desktop directories.\n' >&2
  exit 1
fi

revision="$(git -C "$root" rev-parse HEAD)"
version="$base/releases/$revision"
mkdir -p "$base/releases" "$base/data" "$data_home/applications" "$desktop"
stage="$(mktemp -d "$base/.install-XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT

if [[ ! -d "$version" ]]; then
  mkdir "$stage/release"
  git -C "$root" archive "$revision" github.mjs server.mjs start.sh launch.sh public src package.json |
    tar -xf - -C "$stage/release"
  printf '%s\n' "$revision" >"$stage/release/VERSION"
  mv -T "$stage/release" "$version"
fi
if [[ -f "$root/data/snapshot.json" && ! -e "$base/data/snapshot.json" ]]; then
  install -m 600 "$root/data/snapshot.json" "$base/data/snapshot.json"
fi
ln -s "releases/$revision" "$stage/current"
mv -Tf "$stage/current" "$base/current"

# Escape the launcher path for the Desktop Entry Exec field.
escaped="${base//\\/\\\\}"
escaped="${escaped//\"/\\\"}"
escaped="${escaped//\$/\\\$}"
escaped="${escaped//\`/\\\`}"
escaped="${escaped//%/%%}"
escaped="${escaped//\\/\\\\}"
cat >"$stage/repo-depot.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Repo Depot
Comment=Manage GitHub repositories, releases, and deployments
Exec="$escaped/current/launch.sh"
Icon=applications-development
Terminal=false
Categories=Development;RevisionControl;
DESKTOP
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$stage/repo-depot.desktop"; fi
install -m 644 "$stage/repo-depot.desktop" "$data_home/applications/repo-depot.desktop"
install -m 755 "$stage/repo-depot.desktop" "$desktop/Repo Depot.desktop"
if command -v gio >/dev/null; then
  gio set "$desktop/Repo Depot.desktop" metadata::trusted true 2>/dev/null || true
fi
printf 'Installed Repo Depot %s\nDesktop shortcut: %s/Repo Depot.desktop\n' "$revision" "$desktop"
