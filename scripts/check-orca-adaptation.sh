#!/usr/bin/env bash
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"

command -v jq >/dev/null || { echo 'jq is required' >&2; exit 1; }

for file in \
  docs/orca/team-contract.md \
  docs/orca/upstream-overrides.md \
  bots/manifest.json \
  bots/guide/SOUL.md \
  bots/research/SOUL.md \
  bots/architect/SOUL.md \
  bots/dispatch/SOUL.md \
  bots/dev/SOUL.md \
  bots/qa/SOUL.md \
  bots/retro/SOUL.md \
  skills/orca-team-setup/SKILL.md \
  skills/orca-team-setup/issue-tracker-local.md \
  skills/orca-team-setup/issue-tracker-github.md \
  skills/orca-team-setup/triage-labels-local.md \
  skills/orca-team-setup/triage-labels-github.md \
  skills/orca-team-setup/orca-team.md \
  skills/orca-team-setup/setup-manifest.json \
  scripts/install-orca-bots.sh \
  scripts/link-skills.sh; do
  [[ -s "$file" ]] || { echo "missing Orca artifact: $file" >&2; exit 1; }
done

skills=(
  setup
  clarify
  design
  domain
  spec
  tickets
  triage
  implement
  review
  improve-architecture
  retro
  research
  prototype
  workflow-event
  workflow-dispatch
)

for skill in "${skills[@]}"; do
  file="skills/orca-team-$skill/SKILL.md"
  [[ -f "$file" ]] || { echo "missing required skill: $file" >&2; exit 1; }
  rg -q "^name: \"orca-team-$skill\"$" "$file" || {
    echo "wrong skill name in $file; expected orca-team-$skill" >&2
    exit 1
  }
done

setup="skills/orca-team-setup/SKILL.md"
base='688f28b1fffc493a91d0d92f4a41ec1a8a853194'
for file in AGENTS.md README.md docs/orca/upstream-overrides.md "$setup"; do
  rg -q "$base" "$file" || { echo "missing upstream base in $file" >&2; exit 1; }
done

rg -q 'triage-labels\.md` is mandatory' "$setup" || {
  echo 'setup no longer makes triage labels mandatory' >&2
  exit 1
}
rg -q 'orca-setup\.json' "$setup" || { echo 'setup gate definition is missing' >&2; exit 1; }
rg -q 'setup itself never dispatches' "$setup" || {
  echo 'setup delegation guard is missing' >&2
  exit 1
}
if rg -q 'Skip this section entirely if the `triage` skill' "$setup"; then
  echo 'upstream skip-if-uninstalled behavior returned' >&2
  exit 1
fi
if [[ -e skills/orca-team-setup/issue-tracker-gitlab.md || \
  -e skills/orca-team-setup/issue-source-github.md || -e skills/orca-team-setup/issue-source-gitlab.md ]]; then
  echo 'hosted tracker/source template returned' >&2
  exit 1
fi
if rg -q 'gh label create|glab label create|GitHub Issues with|GitLab Issues with' "$setup"; then
  echo 'remote tracker/label setup returned' >&2
  exit 1
fi
rg -q 'Ask the owner to choose `local` or `github`' "$setup" && \
  rg -q 'Do not mix ticket authorities' "$setup" || {
  echo 'single-authority tracker rule is missing' >&2
  exit 1
}
if rg -qi 'glab|issue source|Source Snapshot|Imported At' "$setup" \
  skills/orca-team-setup/issue-tracker-local.md \
  skills/orca-team-triage/SKILL.md; then
  echo 'unsupported issue integration returned' >&2
  exit 1
fi
rg -q 'do not contact GitLab, Jira, Linear' "$setup" || {
  echo 'GitHub-only integration guard is missing' >&2
  exit 1
}
if rg -q '/setup-matt-pocock-skills' AGENTS.md README.md docs bots skills; then
  echo 'unprefixed setup skill invocation returned' >&2
  exit 1
fi

for skill in spec tickets implement review; do
  rg -q 'orca-setup\.json' "skills/orca-team-$skill/SKILL.md" || {
    echo "missing setup gate in orca-team-$skill" >&2
    exit 1
  }
done

rg -q 'Orca exception' skills/orca-team-clarify/SKILL.md || {
  echo 'clarify lacks the Orca subagent guard' >&2
  exit 1
}
if rg -qi 'parallel sub-?agents' skills/orca-team-review/SKILL.md; then
  echo 'review still promises parallel generic subagents' >&2
  exit 1
fi

expected='["orca-team-clarify","orca-team-design","orca-team-domain","orca-team-improve-architecture","orca-team-spec","orca-team-tickets","orca-team-triage","orca-team-implement","orca-team-review","orca-team-retro","orca-team-research","orca-team-prototype","orca-team-workflow-event","orca-team-workflow-dispatch"]'
actual=$(jq -c '.requiredSkills' skills/orca-team-setup/setup-manifest.json)
[[ "$actual" == "$expected" ]] || { echo "requiredSkills mismatch: $actual" >&2; exit 1; }
manifest="skills/orca-team-setup/setup-manifest.json"
jq -e '.gateStatus == "complete" and .handoffProtocolVersion == 1 and (.teamRoles | length == 7)' "$manifest" >/dev/null
jq -e '.issueTracker == "local" and .supportedIssueTrackers == ["local", "github"] and (has("allowedIssueSources") | not)' "$manifest" >/dev/null

bots='["guide","research","architect","dispatch","dev","qa","retro"]'
actual_bots=$(jq -c '[.bots[].role]' bots/manifest.json | jq -S -c .)
expected_bots=$(jq -S -c . <<<"$bots")
[[ "$actual_bots" == "$expected_bots" ]] || { echo "bot roles mismatch: $actual_bots" >&2; exit 1; }
jq -e 'all(.bots[]; .agent == "codex" and .soul == "SOUL.md")' bots/manifest.json >/dev/null

for role in guide research architect dispatch dev qa retro; do
  soul="bots/$role/SOUL.md"
  rg -q 'orca-setup\.json' "$soul" || { echo "missing setup gate in $soul" >&2; exit 1; }
  if rg -q '\~/.agents/skills|ask-matt|setup-matt-pocock-skills' "$soul"; then
    echo "upstream runtime dependency returned in $soul" >&2
    exit 1
  fi
done

if find skills -mindepth 3 -name SKILL.md -print0 | grep -z .; then
  echo 'nested skill file is not allowed' >&2
  exit 1
fi
if find skills -path '*/agents/openai.yaml' -print0 | grep -z .; then
  echo 'OpenAI-specific skill metadata is not allowed' >&2
  exit 1
fi

echo 'Orca adaptation checks passed.'
