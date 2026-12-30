---
name: "orca-team-research"
description: Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when the user wants a topic researched or docs and API facts gathered.
---

Workflow events in Orca mode: use `/orca-team-workflow-event` at the owning role's handoff boundary. Consumes `research.requested`. Supply report evidence and any owner decision requirement for `research.completed`.

In Orca mode, wait for the `guide -> research` handoff and apply the **In-role verification** rules in `docs/agents/orca-team.md`.

1. Identify the claims to verify and the relevant versions. For independent evidence tracks, inspect each track directly in the current session in a separate focused pass. For example, check official compatibility documents in one pass and trace the corresponding implementation in another. Give each pass a narrow question and require primary-source links or source locations, version bounds, what the evidence establishes and any gaps.
2. If a source check is incomplete, verify the affected claims with additional direct reads or read-only commands. Follow claims back to **primary sources** (official docs, source code, specs, first-party APIs). The researcher resolves conflicting evidence, runs any required prototype and owns the recommendation.
3. Write the findings to a single Markdown file, citing each claim's source. In Orca mode the `research` bot saves it at `.orca/<slug>/research/YYYY-MM-DD-<topic>.md` and handles the workflow handoff. Outside Orca, use the repository's existing notes convention.
