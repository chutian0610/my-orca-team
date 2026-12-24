#!/usr/bin/env bash
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
DESTS=("$HOME/.claude/skills" "$HOME/.agents/skills")

for DEST in "${DESTS[@]}"; do
  if [ -L "$DEST" ]; then
    resolved="$(readlink -f "$DEST")"
    case "$resolved" in
      "$REPO"|"$REPO"/*)
        echo "error: $DEST is a symlink into this repo ($resolved)." >&2
        exit 1
        ;;
    esac
  fi
  mkdir -p "$DEST"
done

for src_dir in "$REPO"/skills/*/; do
  src="${src_dir%/}"
  name="${src##*/}"
  [[ -f "$src/SKILL.md" ]] || continue
  [[ "$name" == orca-team-* ]] || {
    echo "error: $name must use the orca-team- directory prefix" >&2
    exit 1
  }

  for DEST in "${DESTS[@]}"; do
    target="$DEST/$name"
    if [ -e "$target" ] && [ ! -L "$target" ]; then
      echo "error: refusing to replace non-symlink $target" >&2
      exit 1
    fi
    ln -sfn "$src" "$target"
    echo "linked $name -> $src ($DEST)"
  done
done
