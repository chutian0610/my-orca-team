---
name: "orca-team-research"
description: Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when the user wants a topic researched, docs or API facts gathered, or reading legwork delegated to a background agent.
---

Workflow events in Orca mode: use `/orca-team-workflow-event` at the owning role's handoff boundary. Consumes `research.requested`. Supply report evidence and any owner decision requirement for `research.completed`.

Outside Orca, a background agent may do this research with a fresh context window.

Orca mode: if `docs/agents/orca-team.md` exists, the `research` bot performs the investigation directly. Do not spawn a generic research agent; wait for the `guide -> research` handoff.

Its job:

1. Investigate the question against **primary sources** (official docs, source code, specs, first-party APIs), not a secondary write-up of them. Follow every claim back to the source that owns it.
2. Write the findings to a single Markdown file, citing each claim's source.
3. In Orca mode, save it at `.orca/<slug>/research/YYYY-MM-DD-<topic>.md`. Outside Orca, match the repo's existing notes convention.
