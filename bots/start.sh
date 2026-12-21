#!/usr/bin/env bash
# Lance les 4 bots en processus persistants (nohup), un par strategie. Ne relance pas un bot
# qui tourne deja. Les bots reprennent leur etat depuis le registre apres un redemarrage.
set -euo pipefail
cd "$(dirname "$0")/.."
bash bots/deploy.sh > /dev/null
mkdir -p bots/pids logs
for name in momentum meanrev buyhold random; do
  pidf="bots/pids/$name.pid"
  if [ -f "$pidf" ] && kill -0 "$(cat "$pidf")" 2>/dev/null; then
    echo "$name tourne deja (pid $(cat "$pidf"))"; continue
  fi
  # setsid + nohup : le processus survit a la fermeture du terminal
  setsid nohup node bots/bot.js "$name" >> "logs/$name.out" 2>&1 < /dev/null &
  echo $! > "$pidf"
  echo "$name lance (pid $!)"
done
