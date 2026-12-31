# Issue tracker: Local Markdown

This repository uses local Markdown as its only issue tracker. Local intake is the authoritative request record; an optional canonical external reference may identify where an owner adopted an object from, but it never makes that system a second ticket queue.

## Local intake

- One intake issue per file: `.orca/intake/YYYY-MM-DD-<slug>.md`
- `Source:` is `local` for owner conversation and pasted text. `Source:` is `external:<system>` only when the owner provides a canonical external object pointer; that pointer relies on the external system's persistence.
- `Created At:` is the creation timestamp.
- `Category:` carries exactly one configured category label: `bug` or `enhancement`.
- `State:` carries exactly one configured state label: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, or `wontfix`.
- `## Comments` is the append-only local discussion and triage record.
- `## Agent Brief` appears only after triage marks the issue `ready-for-agent`.

Do not persist conversation transcripts or pasted text as intake evidence. Normalize the request, outcome, constraints, acceptance criteria, owner decisions, origin room and time into the local issue. For an external source, persist only the canonical pointer and minimal locating metadata; fetch its content from the external system when needed instead of copying the body, comments, attachments or content hash.

Read `.orca/docs/triage-labels.md` before changing `Category` or `State`; the configured strings win over canonical examples.

## Operations

- **Create**: write one local intake issue with `Source: local`.
- **Fetch**: read the referenced file or resolve a local issue path under `.orca/intake/`.
- **External intake**: use the triage external-intake runner to inspect a canonical GitHub pointer and, after explicit owner approval, adopt only normalized local content plus pointer and minimal metadata.
- **Comment**: append to `## Comments`; prefix AI-generated notes with the triage disclaimer.
- **Close locally**: set `State: wontfix` when appropriate.

If the owner pastes text originally written on another platform, classify it as `Source: local` and normalize it. Only a canonical external object reference, supplied by the owner and confirmed during triage, may be classified as `external:<system>`; without that pointer the claimed platform is not authoritative.

The current external object type is `github:<owner>/<repo>#<number>`. Local intake records the pointer, URL, title, author, external state at import, external update time, import time, origin metadata and a durable owner approval reference. It never records the external body, comments, attachments or content hash; those remain owned by GitHub.

## Implementation workbench

Intake issues are not implementation tickets. After owner approval, an issue may produce:

- Specs: `.orca/<slug>/spec/YYYY-MM-DD-<slug>.md`
- Implementation tickets: `.orca/<slug>/issues/<NN>-<slug>.md`, numbered from `01`
- One ticket per file; never keep a combined tickets file
- `Status:` is one of `ready-for-agent`, `in-progress`, `done`, `blocked`
- `Blocked by:` is machine-readable: use exactly `None` or comma-separated local ticket tokens such as `01-auth,02-schema`

Only `dispatch` edits implementation-ticket `Status` after the tickets are published. `qa` is the only role that increments `Rework attempts`.
