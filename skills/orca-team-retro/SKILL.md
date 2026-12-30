---
name: "orca-team-retro"
description: "Run the Orca Team post-delivery process retrospective: build an evidence-backed timeline, propose at most three workflow improvements, and persist them without creating issues. Use when retro receives dispatch's 流程复盘 handoff."
disable-model-invocation: true
metadata:
  opencode/autoinvoke: "false"
---

Workflow events in Orca mode: use `/orca-team-workflow-event` at the owning role's handoff boundary. Consumes `retro.requested`. Keep the report and candidates in the current owner's conversation.

# Process Retrospective

Run this only after the owner has approved the delivered spec and requested a retro. The subject is the workflow that produced the result, not the code itself.

Orca mode: read `docs/agents/orca-setup.json` first. If the gate is missing or not `complete`, stop and report the missing setup to the owner; `guide` owns repair. Follow `docs/agents/orca-team.md` and do not dispatch generic subagents.

## Scope

- Review process friction: intake, clarification, research returns, ticket boundaries, handoffs, worktree/branch handling, dual-axis review, final-spec review, owner review, blocked new scope, and evidence persistence.
- Review process evidence: authoritative tracker records, Orca item activity, spec/ADRs, QA reports, rework counts, return ledger, circuit-breaker decisions, and the slug's commit timeline.
- Do not review code quality or architecture. Record architecture ideas only as out-of-scope observations and route them later through `guide -> architect`.
- Do not create issues, intakes, tickets, items, worktrees, branches, tests, or production changes.

## Process

1. **Validate the handoff**
   - Require dispatch's `retro.requested` event with repository path, tracker mode/records, integration branch, final-spec conclusion, owner approval evidence, and report paths. Include rework/circuit/return records when they exist.
   - Do not acknowledge dispatch. Start directly.
2. **Build the timeline**
   - Reconstruct when work entered each responsibility edge, where it waited, where it returned, and what evidence was produced.
   - Prefer authoritative records over chat memory. If records disagree, stop and show both to the owner.
3. **Find systemic process causes**
   - Separate one-off noise from a repeatable bottleneck. A finding must name the step, role boundary, evidence, proposed process change, and a durable check or artifact that would prove improvement next time.
   - Do not propose actions that require a role to bypass its contract.
4. **Persist the report**
   - Write `.orca/<slug>/retro/YYYY-MM-DD-retro.md` with `## Evidence`, `## Findings`, `## Retro候选`, and `## Rejected observations`.
   - Emit at most three candidates, classified as `automated-check`, `navigation`, `coding-standard`, `tool-economy`, or `information-access`, with strength `Strong`, `Worth exploring`, or `Speculative`.
   - Every candidate must be independently actionable through the normal `guide` intake; do not bundle unrelated fixes.
5. **Return control to the owner**
   - Print the report path and a compact candidate summary in the owner-facing room.
   - State that approved candidates must be created one by one by `guide`; this skill never creates them.
   - Tell the owner to ask `dispatch` for `复盘完成:<slug>` or `跳过复盘收尾:<slug>` when the feature item should be closed.
