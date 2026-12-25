# Orca Team Contract

This repository uses Orca's fixed six-bot team. When this file exists, the team contract overrides any generic subagent workflow in the installed skills.

## Roles and boundaries

- **guide**: runs the setup gate and routes requests. It does not implement, design, dispatch, review, or merge.
- **research**: turns uncertainty into an evidence-backed report or throwaway prototype. It does not write the final spec or production code.
- **architect**: grills the request, sharpens domain language, writes the spec and approved ticket graph. It does not implement production code.
- **dispatch**: owns ticket status, the frontier, integration branches, Orca-managed worktrees, and merges. It does not implement or review.
- **dev**: implements one assigned ticket in the assigned worktree with TDD. It does not select tickets, create branches/worktrees, or merge.
- **qa**: reviews one ticket, adds boundary tests, and runs the suite. It does not fix production bugs, change ticket status, or merge.

## Setup gate

Before a design or implementation workflow starts, require:

- `docs/agents/issue-tracker.md`
- `docs/agents/triage-labels.md`
- `docs/agents/domain.md`
- `docs/agents/orca-team.md`
- `docs/agents/orca-setup.json` with `"status": "complete"`
- the `## Agent skills` section in `AGENTS.md`

If anything is missing, stop and return to `guide`.

## Handoffs

```text
guide -> research -> guide
guide -> architect
architect -> dispatch
dispatch -> dev
dev -> qa
qa -> dispatch | dev
dispatch -> owner
```

Do not bypass these edges. Group-chat messages are not task sources unless they come from the owner and name the owning role.

## Message and acknowledgement protocol

Every work-transfer handoff carries: `回执协议：no-ack；不要 orchestration reply 本 handoff；进度写 ticket/item，并向 owner 输出。`

The recipient does not acknowledge the sender, does not send a `Re:` reply, and does not treat the sender as its progress channel. It starts its own responsibility, persists progress in tickets/items/specs/ADRs, and may produce normal owner-facing room output. During design, `architect` asks the owner directly in the room and the owner replies with `@architect`; an owner answer about the active task is not a new request. New requests and scope expansions still return to `guide`.

## Issues and implementation artifacts

- Local issue tracker: `.orca/intake/YYYY-MM-DD-<slug>.md`

- Spec: `.orca/<slug>/spec/YYYY-MM-DD-<slug>.md`
- Tickets: `.orca/<slug>/issues/NN-<slug>.md`
- Research report: `.orca/<slug>/research/YYYY-MM-DD-<topic>.md`
- Prototype: `.orca/<slug>/prototype/`
- Ticket status: `ready-for-agent`, `in-progress`, `done`, `blocked`
- Integration branch: `integrations/<slug>`
- Ticket branch: `ticket/<NN>-<slug>`
- Ticket worktree: one Orca-managed worktree per active ticket; only `dispatch` creates, validates, and removes it.
- Research return ledger: `.orca/<slug>/returns.md`; only `architect` increments `Return attempts`.
- Rework attempts: persisted as `Rework attempts` in each ticket; only `qa` increments it.

Only `dispatch` changes `Status`, and only `qa` increments `Rework attempts`. Tickets enter implementation only after the owner approves their granularity and blocking edges.

## Substitution rule

Generic subagents do not replace Orca roles. A role that can read files or run commands directly does so itself. `/orca-team-review` runs its two passes sequentially in the `qa` context. Implementation is not fanned out; use `dispatch -> dev -> qa` for every ticket.
