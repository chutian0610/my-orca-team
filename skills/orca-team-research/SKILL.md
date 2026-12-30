---
name: "orca-team-research"
description: Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when the user wants a topic researched, docs or API facts gathered, or reading legwork delegated to a background agent.
---

Workflow events in Orca mode: use `/orca-team-workflow-event` at the owning role's handoff boundary. Consumes `research.requested`. Supply report evidence and any owner decision requirement for `research.completed`.

In Orca mode, wait for the `guide -> research` handoff and apply the **In-role native subagents** rules in `docs/agents/orca-team.md`.

1. Identify the claims to verify and the relevant versions. For a question with independent evidence tracks, launch a read-only native subagent per distinct question or source group. Start them concurrently when supported. For example, one can check official compatibility documents while another traces the corresponding implementation. Give each a narrow question and ask for primary-source links or source locations, version bounds, what the evidence establishes and any gaps.
2. Investigate small questions directly. If the target contract or harness does not allow delegation, or a source check fails or is incomplete, verify the affected claims directly. Follow claims back to **primary sources** (official docs, source code, specs, first-party APIs). The parent researcher resolves conflicting evidence, runs any required prototype and owns the recommendation.
3. Write the findings to a single Markdown file, citing each claim's source. In Orca mode the `research` bot saves it at `.orca/<slug>/research/YYYY-MM-DD-<topic>.md` and handles the workflow handoff. Outside Orca, use the repository's existing notes convention.
