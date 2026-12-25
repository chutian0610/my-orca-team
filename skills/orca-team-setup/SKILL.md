---
name: "orca-team-setup"
description: "Configure a repository for the Orca-adapted engineering skills: a local Markdown issue tracker, mandatory local triage labels, domain docs, team contract, and an atomic setup gate. Run once before first use."
disable-model-invocation: true
---

# Setup Orca-Adapted Skills

Prepare one repository for the Orca Team workflow. This is a prompt-driven setup: inspect, propose, get owner confirmation, write, verify, and only then report completion.

Resolve the target repository's absolute path before doing anything. If the invocation does not name it and the current working directory is not the target, ask the owner. All target-repo paths below are relative to that root.

This skill is self-contained at runtime. `docs/orca/team-contract.md` in the skill source repository is a maintainer-facing copy, not a runtime dependency. The runtime contract is [orca-team.md](./orca-team.md); setup writes it into the target repository.

## Hard rules

- The only issue tracker is local Markdown under `.orca/intake/`. Do not configure a hosted issue queue.
- Orca does not discover, import, fetch, create, comment on, label, edit, close, or reopen issues on a hosted platform. Owner-provided text and local files are the only inputs.
- `triage-labels.md` is mandatory. A missing or hidden `orca-team-triage` skill is an installation failure; never skip its configuration.
- `AGENTS.md` is canonical. If `CLAUDE.md` also exists, replace its body with a pointer to `AGENTS.md`; do not maintain duplicate instructions.
- Never say setup is complete unless every artifact passes the final verification.
- Never hand off to `research`, `architect`, `dispatch`, `dev`, or `qa` from setup. Setup only writes files and reports.
- Do not change the six Orca roles. They are a compatibility contract, not per-repo preferences.

## 1. Inspect

Read the repository before asking anything:

- existing `AGENTS.md`, `CLAUDE.md`, `docs/agents/`, and `docs/agents/orca-setup.json`
- existing `GLOSSARY.md`, `GLOSSARY-MAP.md`, legacy `CONTEXT*.md`, and `docs/adr/`
- existing `.orca/` conventions, especially `.orca/intake/`
- installed copies of the skill bundle: `orca-team-clarify`, `orca-team-design`, `orca-team-domain`, `orca-team-spec`, `orca-team-tickets`, `orca-team-triage`, `orca-team-implement`, `orca-team-review`, `orca-team-research`, and `orca-team-prototype`

If the bundle comes from this repository, all of these skill folders exist beside setup. If the current harness exposes only setup, report which named skills are missing and stop after writing nothing unless the owner explicitly asks to repair the installation.

## 2. Confirm local tracking

The tracker decision is fixed and does not need a platform choice: all issues are local Markdown under `.orca/intake/`. Confirm the owner accepts this local-only rule before writing.

The tracker contract also defines the implementation split:

- intake issues live at `.orca/intake/YYYY-MM-DD-<slug>.md`;
- specs live at `.orca/<slug>/spec/YYYY-MM-DD-<slug>.md`;
- implementation tickets live at `.orca/<slug>/issues/NN-<slug>.md`;
- dispatch owns the ticket `Status` field;
- integration branches are `integrations/<slug>`;
- ticket branches are `ticket/<NN>-<slug>`.
- implementation worktrees are Orca-managed and are created, validated, and removed only by `dispatch`.

If the owner supplies a request copied from elsewhere, capture that text as local request content. Setup and triage never contact an external platform to resolve or refresh it.

## 3. Confirm the draft

Show the owner a compact draft with:

- local tracker path and file schema;
- default local category/state labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`;
- single-context domain docs unless inspection found several bounded contexts;
- `AGENTS.md` as canonical and, when applicable, the proposed `CLAUDE.md` pointer;
- the exact file list that will be written.

Wait for approval. If `AGENTS.md` and `CLAUDE.md` both already contain substantive content, show both options and let the owner decide which becomes canonical; otherwise use `AGENTS.md` without another question.

## 4. Write the target-repo contract

After approval, write:

- `docs/agents/issue-tracker.md`, using [issue-tracker-local.md](./issue-tracker-local.md).
- `docs/agents/triage-labels.md`, using [triage-labels.md](./triage-labels.md).
- `docs/agents/domain.md`, using [domain.md](./domain.md).
- `docs/agents/orca-team.md`, using [orca-team.md](./orca-team.md).
- an `## Agent skills` section in `AGENTS.md`, pointing to all four contract files and stating that `docs/agents/orca-setup.json` is the setup gate.

Create `.orca/intake/` and verify it is writable.

Create `GLOSSARY.md` and `docs/adr/` lazily when a real term or decision arrives.

For `CLAUDE.md`, use exactly this body when `AGENTS.md` is canonical:

```markdown
# CLAUDE.md

Agent instructions live in `AGENTS.md`. Read and update them there.
```

Do not copy the skills block into both files.

## 5. Write the setup gate

After every other artifact exists, write `docs/agents/orca-setup.json`:

```json
{
  "status": "complete",
  "upstreamBase": "mattpocock/skills@688f28b1fffc493a91d0d92f4a41ec1a8a853194",
  "issueTracker": "local",
  "domainDocs": "single-context",
  "canonicalInstructions": "AGENTS.md",
  "teamRoles": ["guide", "research", "architect", "dispatch", "dev", "qa"],
  "requiredSkills": ["orca-team-clarify", "orca-team-design", "orca-team-domain", "orca-team-spec", "orca-team-tickets", "orca-team-triage", "orca-team-implement", "orca-team-review", "orca-team-research", "orca-team-prototype"],
  "verifiedAt": "<UTC ISO-8601 timestamp>"
}
```

Do not add an `issueSources` field. Use `status: incomplete` only while repairing an existing partial setup. Any consumer must treat `incomplete`, malformed JSON, or a missing file as "not set up".

## 6. Verify atomically

Re-read the target repo and check all of:

1. all four `docs/agents/*.md` contract files exist and are non-empty;
2. `AGENTS.md` contains an `## Agent skills` section naming all four;
3. `CLAUDE.md`, when present, points only to `AGENTS.md`;
4. `orca-setup.json` is valid, has `status: complete`, `issueTracker: local`, and no remote-source configuration;
5. `.orca/intake/` exists and the tracker contract's local paths actually work in this repo;
6. each configured category/state label mapping is present and unambiguous;
7. each required named skill folder or available skill is reachable; and
8. no skill file was edited to store target-repo state.

If any check fails, keep or set the gate to `incomplete`, report the exact failed check, and stop. Do not summarize partial output as "setup complete" and do not propose delegation.

## 7. Report

Report only after verification:

- the verified file list;
- the local tracker and local category/state mappings;
- missing prerequisite, if the owner asked setup to diagnose rather than repair it;
- the next owner action, which is to submit the requirement through `guide`; setup itself never dispatches.

To change layout later, rerun setup from inspection. It may repair a partial setup, but the completion gate is rewritten only after all checks pass.
