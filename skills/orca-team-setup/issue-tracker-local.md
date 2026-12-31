# Issue tracker: Local Markdown

This repository uses local Markdown as its only issue tracker. Orca does not integrate with a hosted issue queue.

## Local intake

- One intake issue per file: `.orca/intake/YYYY-MM-DD-<slug>.md`
- `Source:` is always `local`.
- `Created At:` is the creation timestamp.
- `Category:` carries exactly one configured category label: `bug` or `enhancement`.
- `State:` carries exactly one configured state label: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, or `wontfix`.
- `## Comments` is the append-only local discussion and triage record.
- `## Agent Brief` appears only after triage marks the issue `ready-for-agent`.

Read `.orca/docs/triage-labels.md` before changing `Category` or `State`; the configured strings win over canonical examples.

## Operations

- **Create**: write one local intake issue with `Source: local`.
- **Fetch**: read the referenced file or resolve a local issue path under `.orca/intake/`.
- **Comment**: append to `## Comments`; prefix AI-generated notes with the triage disclaimer.
- **Close locally**: set `State: wontfix` when appropriate.

If the owner pastes text originally written on another platform, save only that owner-provided text as local request content. Do not connect to, read from, or write to the other platform.

## Implementation workbench

Intake issues are not implementation tickets. After owner approval, an issue may produce:

- Specs: `.orca/<slug>/spec/YYYY-MM-DD-<slug>.md`
- Implementation tickets: `.orca/<slug>/issues/<NN>-<slug>.md`, numbered from `01`
- One ticket per file; never keep a combined tickets file
- `Status:` is one of `ready-for-agent`, `in-progress`, `done`, `blocked`
- `Blocked by:` is machine-readable: use exactly `None` or comma-separated local ticket tokens such as `01-auth,02-schema`

Only `dispatch` edits implementation-ticket `Status` after the tickets are published. `qa` is the only role that increments `Rework attempts`.
