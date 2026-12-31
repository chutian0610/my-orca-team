---
name: "orca-team-workflow-gate"
description: "Run read-only Orca Team workflow gates for committed setup contracts, implementation workbenches, review fixed points and merge refs. Use before handoffs, dispatch, worktrees, reviews or merges."
compatibility: "Requires Node.js 22+ and Git."
---

# Orca Team Workflow Gate

Run one shared, read-only gate before a role takes a side effect. The owning role interprets the result, asks the owner for a commit or repair when needed, and alone performs its authorized action. This skill never commits, stages, deletes, edits artifacts, changes tickets, sends handoffs, creates worktrees, or merges.

Run the CLI from the installed skill:

```bash
node <gate-skill>/scripts/gate.mjs setup-contract --repo <repository> [--path <path>]...
node <gate-skill>/scripts/gate.mjs implementation-workbench --repo <repository> --intake <tracker.intake> --spec <path> --slug <slug> --tickets-dir <path> [--path <path>]...
node <gate-skill>/scripts/gate.mjs fixed-point --repo <repository> --base <sha> --head <sha> [--base-ref <ref>] [--head-ref <ref>]
node <gate-skill>/scripts/gate.mjs final-report-path --repo <repository> --slug <slug> --review-id <reviewId>
```

`final-report-path` resolves the absolute `<git-common-dir>/orca-final-reports/<slug>/<reviewId>.md` path for one final-spec review. QA writes the report there after review and tests. Dispatch uses the same command to check the handoff path. The Git shared directory keeps reports accessible from linked worktrees and lets `fixed-point` check the entire worktree before and after review.

Every result is JSON. `ok: true` means only that the requested read-only gate passed; it never authorizes a role beyond its SOUL. On failure the CLI exits 1 and `failures` names the exact paths or Git invariant. Show those facts to the owner. A claim that a commit is done requires a fresh run; verbal confirmation is not evidence.

## Gates

### `setup-contract`

Read `.orca/docs/orca-setup.json` first. Verify the setup contract is complete, uses protocol version 5, binds `.orca/docs/orca-workflow.json`, and has `AGENTS.md`, `CLAUDE.md` when present, and the six files under `.orca/docs/` tracked at HEAD with no path-scoped working-tree drift. Also verify an existing `.orca/docs/adr/` is committed and clean, and reject legacy `docs/adr/`. Add initial `.orca/` intake artifacts with repeatable `--path`. `guide` runs this before triage or an outgoing design/research handoff. `dispatch` repeats it before creating an item, claiming a ticket, or creating a worktree. `setup` also uses it after writing target-repo artifacts.

### `implementation-workbench`

Verify the durable implementation inputs are committed and clean before implementation. Pass the envelope's `tracker.intake`, spec and `ticketsDir` with its slug. `--intake` accepts `.orca/intake/YYYY-MM-DD-<slug>.md` and the legacy `.orca/intake/<slug>.md`. The gate checks only the named intake. `--spec` names a file inside `.orca/<slug>/spec/` and `--tickets-dir` names `.orca/<slug>/issues`. The intake and spec must be regular files at HEAD and in the worktree. The gate also checks `.orca/<slug>/returns.md`, `GLOSSARY.md`, and `.orca/docs/adr/` when they exist, and rejects legacy `docs/adr/`. Add any domain or research artifact that this design depends on with repeatable `--path`. `architect` runs this before `implementation.requested`. `dispatch` repeats it before frontier side effects.

### `fixed-point`

Verify two full commit IDs resolve to the supplied commits, optional refs still point at them, HEAD is at `head`, the whole worktree is clean including untracked files, `base` is an ancestor of `head`, and the reviewed diff is non-empty. `qa` uses it before ticket and final-spec review. `dispatch` uses it with the final Base/Head pair before an owner-approved merge.

## Failure handling

- Missing setup contract or protocol drift: return to `guide` for `/orca-team-setup`.
- Uncommitted or drifted gate paths: stop the turn or side effect, show the exact paths and suggested path-scoped commands, and wait for the owner to commit.
- Dirty review tree or ref drift: invalidate stale evidence and route according to the owning SOUL.
- CLI execution failure is a gate failure, never a reason to bypass the gate.
