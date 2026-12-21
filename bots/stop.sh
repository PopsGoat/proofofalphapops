#!/usr/bin/env bash
cd "$(dirname "$0")/.."
for f in bots/pids/*.pid; do
  [ -f "$f" ] || continue
  pid=$(cat "$f"); name=$(basename "$f" .pid)
  if kill "$pid" 2>/dev/null; then echo "$name arrete (pid $pid)"; fi
  rm -f "$f"
done
