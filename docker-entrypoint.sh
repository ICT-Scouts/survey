#!/bin/sh
# Bind-Mounts gehören auf dem Host meist root. Der Container startet deshalb
# kurz als root, richtet das Datenverzeichnis ein und läuft dann als "node".
set -e

if [ "$(id -u)" = "0" ]; then
  mkdir -p "${DATA_DIR:-/data}"
  chown -R node:node "${DATA_DIR:-/data}"
  exec su-exec node "$@"
fi

exec "$@"
