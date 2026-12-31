#!/bin/sh
# Runs a command in a checkout whose installed packages come from a shared base. Called inside a namespace of its
# own, where mounts are private and end with the command. See src/roadmap/packages.ts.
# layers.sh HOME look|work COUNT [BASE FOLDER]... COMMAND...
set -eu
cd "$1"; mode=$2; count=$3; shift 3
kept=.layers/kept
if [ "$mode" = work ]; then
  # Two mounts must not write to one layer. The lock ends with the command, also after a crash. A second command
  # in the same checkout sees what the first has written, and what it writes itself ends with it.
  exec 9>>.layers/lock
  if flock -w 1 9; then own=$kept; else own=$(mktemp -d .layers/more.XXXXXX); fi
fi
i=0
while [ "$i" -lt "$count" ]; do
  base=$1 folder=$2; shift 2
  if [ -d "$folder" ]; then
    lower=$kept/$i/upper:$base
    if [ "$mode" = work ]; then
      [ "$own" != "$kept" ] || lower=$base
      mkdir -p "$own/$i/upper" "$own/$i/work"
      mount -t overlay overlay -o "userxattr,lowerdir=$lower,upperdir=$own/$i/upper,workdir=$own/$i/work" "$folder"
    else
      mount -t overlay overlay -o "userxattr,lowerdir=$lower" "$folder"
    fi
  fi
  i=$((i + 1))
done
exec "$@"
