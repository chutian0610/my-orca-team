#!/usr/bin/env bash
set -euo pipefail

offer=false
for argument in "$@"; do
  [[ "$argument" == "--offer" ]] || { echo "usage: install-orca-bots.sh [--offer]" >&2; exit 2; }
  offer=true
done

REPO="$(cd "$(dirname "$0")/.." && pwd)"
MANIFEST="$REPO/bots/manifest.json"
BOTS_HOME="${ORCA_BOTS_HOME:-$HOME/.orca/bots}"

[[ -r "$MANIFEST" ]] || { echo "missing bot manifest: $MANIFEST" >&2; exit 1; }
command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }

updated=0
proposals=0

while IFS=$'\t' read -r role agent purpose soul_relative; do
  [[ -n "$role" && -n "$agent" && -n "$purpose" && -n "$soul_relative" ]] || {
    echo "invalid manifest entry for role: ${role:-<empty>}" >&2
    exit 1
  }

  soul="$REPO/bots/$role/$soul_relative"
  [[ -r "$soul" ]] || { echo "missing SOUL for $role: $soul" >&2; exit 1; }

  target="$BOTS_HOME/$role/SOUL.md"
  if [[ ! -f "$target" ]]; then
    echo "missing: $role"
    if [[ "$offer" == true ]]; then
      command -v orca >/dev/null || { echo "orca CLI is required for --offer" >&2; exit 1; }
      orca bot create --offer --name "$role" --agent "$agent" --purpose "$purpose"
    else
      cat <<EOF
  orca bot create --offer --name "$role" --agent "$agent" --purpose "$purpose"
  owner 接受后重新运行本脚本，把仓库版 SOUL.md 安装进去。
EOF
    fi
    proposals=$((proposals + 1))
    continue
  fi

  if cmp -s "$soul" "$target"; then
    echo "unchanged: $role"
    continue
  fi

  backup="$target.backup-before-orca-team"
  if [[ ! -f "$backup" ]]; then
    cp "$target" "$backup"
    echo "backed up: $role -> $backup"
  fi
  cp "$soul" "$target"
  echo "installed: $role"
  updated=$((updated + 1))
done < <(jq -r '.bots[] | [.role, .agent, .purpose, .soul] | @tsv' "$MANIFEST")

if (( proposals > 0 )) && [[ "$offer" == true ]]; then
  echo "已提交 $proposals 个 bot 创建提案；owner 接受后重跑本脚本同步 SOUL.md。" >&2
elif (( proposals > 0 )); then
  echo "需要 owner 批准创建 $proposals 个缺失 bot；创建后重跑本脚本。" >&2
fi
if (( updated > 0 )); then
  echo "已更新 $updated 个 bot；请重载 Orca bots 后继续。" >&2
elif (( proposals == 0 )); then
  echo "所有已存在的 bot SOUL 均已同步。"
fi
