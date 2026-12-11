#!/usr/bin/env bash
set -eu
root="$(cd "$(dirname "$0")" && pwd)"
exec node "$root/server.mjs"
