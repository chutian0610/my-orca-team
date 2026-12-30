---
name: "orca-team-design"
description: A relentless interview to sharpen a plan or design, which also creates docs (ADR's and glossary) as we go.
disable-model-invocation: true
---

Workflow events in Orca mode: use `/orca-team-workflow-event` at the owning role's handoff boundary. Consumes `design.requested`. Supply `research.returned` evidence or prepare the confirmed `implementation.requested` input.

Call the Skill tool twice, for "orca-team-clarify" and "orca-team-domain".

Orca mode: if `docs/agents/orca-team.md` exists, `architect` performs both disciplines directly in its own context. Do not dispatch generic subagents, and follow the setup gate in `docs/agents/orca-setup.json`.
