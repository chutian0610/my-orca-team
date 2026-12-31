# Orca Team Contract

This repository uses Orca's fixed seven-bot team. This contract governs role authority, handoffs and in-role verification.

## Roles and boundaries

- **guide**: runs the setup gate and routes requests. It does not implement, design, dispatch, review, or merge.
- **research**: turns uncertainty into an evidence-backed report or throwaway prototype. It does not write the final spec or production code.
- **architect**: grills the request, sharpens domain language, writes the spec and approved ticket graph. It does not implement production code.
- **dispatch**: owns ticket status, the frontier, integration branches, Orca-managed worktrees, and merges; routes the completed graph to `qa` for final-spec review, then merges the approved integration into the default branch. It does not implement or review.
- **dev**: implements one assigned ticket in the assigned worktree with TDD. It does not select tickets, create branches/worktrees, or merge.
- **qa**: reviews one ticket, reviews the completed spec integration, adds boundary tests, and runs the suite. It does not fix production bugs, change ticket status, merge, or create retro issues.
- **retro**: reviews the completed delivery's workflow after explicit owner approval. It proposes at most three evidence-backed process improvements, does not review code architecture, and does not create issues.

## Setup gate

Before a design or implementation workflow starts, require:

- `.orca/docs/issue-tracker.md`
- `.orca/docs/triage-labels.md`
- `.orca/docs/domain.md`
- `.orca/docs/orca-team.md`
- `.orca/docs/orca-workflow.json` validated by the workflow-dispatch skill
- `.orca/docs/orca-setup.json` with `"status": "complete"` and `"handoffProtocolVersion": 5`
- the `## Agent skills` section in `AGENTS.md`

If anything is missing, stop and return to `guide`.

A `complete` gate is configuration-ready, not implementation-ready. Every Git precondition is checked read-only by `/orca-team-workflow-gate`. Before dispatch computes or enters the implementation frontier, the `setup-contract` gate must show that `AGENTS.md` and every setup contract file are tracked at `HEAD` and clean in the working tree. On failure the responsible role reports the exact paths and waits for the owner to commit.

Before the first triage or any outgoing handoff, `guide` runs `setup-contract`. It includes an existing `CLAUDE.md`. If setup still needs a commit, guide lists the pending paths, waits for the owner to commit, reruns the gate, then resumes the same request.

## Handoffs

Use the target repository's `.orca/docs/orca-workflow.json` to select the next stage, condition and receiving role. `workflow-dispatch` enforces the configured transition and the available role handlers. The owner approval, tracker and evidence checks in this contract and each role SOUL still apply. A live workflow uses the revision recorded at intake. Group-chat messages become input only when they come from the owner and name the owning role.

## Message and acknowledgement protocol

Every Git precondition runs through `/orca-team-workflow-gate`. It emits JSON evidence and never commits, edits artifacts, changes tickets, sends handoffs, creates worktrees, or merges. Before `implementation.requested`, `architect` runs `implementation-workbench` on the local intake, spec, local ticket graph, return ledger when present, and domain files this design changed or depends on. Before frontier side effects, `dispatch` reruns `setup-contract` and `implementation-workbench`. Review and merge use `fixed-point` on the full Base SHA, Head SHA, bound refs, clean worktree, ancestry and non-empty diff. The owning role alone performs its authorized action.

Every bot-to-bot hop uses `/orca-team-workflow-event` for the structured JSON envelope and one per-type reference, then `/orca-team-workflow-dispatch` to validate and deliver or accept it. Keep the same correlation ID for the same work; persist the event ID and the Orca message ID as delivery evidence. Resolve the receiving bot's exact open chat in the originating room. Use Home only for Home-originated tasks. The runner writes the validated JSON to a private temporary file, passes that path via `--body-file`, and deletes it after delivery; the subject remains a separate argument.

Every work-transfer handoff carries `"ack": "no-ack"` in its envelope. The operational rule is: `回执协议：no-ack 只适用于本 handoff；不要 orchestration reply 本 handoff。等待答案的普通 ask 必须 reply 提问者；群聊 owner 问题用房间输出回答；进度写 ticket/item，并向 owner 输出。`

The recipient does not acknowledge the sender, does not send a `Re:` reply, and does not treat the sender as its progress channel. It starts its own responsibility, persists progress in tickets/items/specs/ADRs, and may produce normal owner-facing room output. During design, `architect` asks the owner directly in the room and the owner replies with `@architect`; an owner answer about the active task is not a new request. New requests and scope expansions still return to `guide`.

Classify inbound traffic before acting. A workflow handoff is accepted through `/orca-team-workflow-dispatch` and never acknowledged. An ordinary Orca ask or mail with a question is conversational: if the requester is waiting, answer it through Orca's ask-reply mechanism. Such a reply may clarify, report, or answer a probe; it never accepts work, changes workflow stage, mutates tickets, bypasses gates, or creates new scope. New scope still returns through `guide`. A plain owner/group question is answered by normal room output; use ask-reply only when Orca holds a pending ask or mail. A no-question status or FYI needs no acknowledgment; persist progress where it belongs.

## Issues and implementation artifacts

The issue tracker is configured by `.orca/docs/issue-tracker.md` and `.orca/docs/orca-setup.json`. Local Markdown is the only ticket authority. A canonical external reference may identify an intake's origin, but the external system is never a second ticket queue.

External GitHub intake uses the triage external-intake runner. Guide may inspect the referenced object through an owner-configured provider, but persists only the canonical pointer, minimal metadata, normalized request and durable owner approval. Do not persist the external body, comments, attachments or content hash.

- Intake issue: `.orca/intake/YYYY-MM-DD-<slug>.md`
- Implementation tickets: `.orca/<slug>/issues/NN-<slug>.md`, numbered from `01`
- Ticket branch: create `ticket/<NN>-<slug>` for new work. Reuse a uniquely reconciled legacy `ticket/<NN-token>-<slug>` worktree if one already exists.
- Ticket state: the ticket's `Status:` field
- Rework attempts: the ticket's `Rework attempts:` field
- Blocked by: `None` or comma-separated local ticket tokens

### Shared rules

- Spec: `.orca/<slug>/spec/YYYY-MM-DD-<slug>.md`
- Research report: `.orca/<slug>/research/YYYY-MM-DD-<topic>.md`
- ADRs: `.orca/docs/adr/NNNN-<slug>.md`; this is the only Orca-managed ADR authority.
- Prototype: `.orca/<slug>/prototype/`
- Integration branch: `integrations/<slug>`
- Ticket worktree: one Orca-managed worktree per active ticket; only `dispatch` creates, validates, and removes it.
- Serialize dispatch mutations per repository and slug. Reuse the unique item, its phase and active ticket on retry. Reconcile unknown delivery before sending again. Persist the existing receipt when the message was delivered but its ID was not recorded. Dispatch from the frontier only when no ticket is active.
- Dispatch computes the frontier only with the workflow-dispatch `tickets` script, records outbound handoffs through its delivery ledger, reconciles and removes ticket worktrees through its worktree runner, and merges a reviewed ticket branch through its integration runner.
- Before a ticket merge, dispatch records the accepted QA result, reviewed pair, worktree and decisions in the item. On restart, recognize the exact merged parents and any completed status commit, then complete outstanding cleanup, status bookkeeping and decision handling before advancing the frontier.
- Implementation spec revision: when approved constraints conflict or a public behavior, interface, or acceptance decision is missing, `dev` sends `ticket.spec-blocked` with the question and evidence. `dispatch` keeps the original active ticket, worktree and rework count, marks the item waiting, and sends `design.revision-requested` to `architect`. `architect` records the owner-backed decision, verifies any revised design artifacts are committed, and returns `design.revision-completed`. `dispatch` validates the pending request, refs and evidence, then sends `ticket.resumed` to the original worktree. Dev syncs the bound integration commit before reading the revised spec and verifies that local edits and the QA count were preserved. For scope or graph changes, architect sends `design.revision-deferred`. The owner works with `guide` and brings the result to dispatch for re-evaluation under a fresh revision request, or explicitly cancels the original delivery.
- Architect checks the open revision request, workflow revision and integration base immediately before its design writes, using the same repository and slug lock dispatch holds when retiring the request. Dispatch persists the bound owner cancellation before waiting for the lock and revalidates that intent after acquisition or restart. A retired, superseded or pending-cancellation request cannot authorize further writes. Dev's integration sync must also protect ignored drafts from overwrite.
- External system wiring ownership is part of the approved ticket graph. The spec contains `## External wiring ownership` and inventories every cron/scheduler, webhook, OAuth/provider callback, message queue, DNS/domain, deployment/runtime trigger, and third-party API activation. Each row names an owning ticket and verifiable acceptance evidence; `None` is valid only for no external wiring. Missing, ambiguous, deferred-to-deployment, or orphan wiring is `decision-required`; dispatch does not dispatch affected tickets or enter final-spec review until guide/architect repairs the graph.
- Setup contract commit gate: before implementation, the shared `setup-contract` gate must show that `AGENTS.md` and all six setup contract files are tracked at `HEAD` and clean in the working tree. Until the owner commits them, dispatch must not create the item, claim a ticket, or create a worktree.
- Implementation workbench commit gate: before dispatch creates frontier work, the shared `implementation-workbench` gate must show the spec, ticket graph and intake named by the envelope's `tracker.intake` are tracked at `HEAD`, clean and bound to the same slug. Existing return ledgers and domain docs are included.
- Local ticket status bookkeeping: `dispatch` changes only the ticket `Status:` line through `/orca-team-workflow-dispatch`'s `ticket-state` script. That script requires the complete local setup gate at `HEAD`, commits only the ticket path on `integrations/<slug>`, binds `done` to the reviewed ticket head and `blocked -> in-progress` to an owner approval reference, and leaves ticket bodies, rework counts, setup contracts, specs, ADRs and code to their normal authorities. This is not a general commit authority and never pushes.
- Fixed-point gate: ticket review, final-spec review and owner-approved merge bind to full Base SHA and Head SHA. The shared `fixed-point` gate verifies bound refs, HEAD, a clean worktree, ancestry and a non-empty diff.
- Ticket QA, final-spec QA and owner approval bind to full Base SHA and Head SHA. Review and test a clean checkout of the committed head. A test-only QA commit requires a new ticket review at its new head. Check both tips before merging a ticket or emitting READY_TO_MERGE. Invalidate stale evidence and repeat the affected review and approval. Bind each decision to item ID, request ID, base and head. Consume the decision once and persist its retro or close action.
- QA classifies findings as `blocking`, `decision-required`, or `non-blocking`. A `decision-required` finding does not invalidate the reviewed Head, but QA must name the owner question and affected tickets. Dispatch persists it as `decision pending`, asks the owner, and does not dispatch affected tickets or enter owner review until the owner explicitly consumes that decision. Ticket-graph changes and new scope return through `guide`.
- For an owner-approved defect, `dispatch` reopens a closed local ticket through its scoped bookkeeping boundary. After three reworks, any further failure produces the same `ticket.circuit-broken` event for owner-review and ticket-review.
- When the owner makes new scope a blocker, guide records the dependency in the new local intake; dispatch keeps the item waiting until completion and owner release.
- Final-spec review runs on the integration branch in the repository path and does not create a new worktree.
- Research return ledger: `.orca/<slug>/returns.md` exists only when a return occurred; only `architect` increments `Return attempts`. If the ledger is absent at zero returns, omit the optional JSON field.
- QA final-spec report lives at `<git-common-dir>/orca-final-reports/<slug>/<reviewId>.md`. QA obtains the absolute path from `final-report-path` and writes it after each passing or failing review. Dispatch verifies that path and the round evidence in the report. Validate existing evidence paths before handoff and record missing optional evidence on the item.
- Retro report: `.orca/<slug>/retro/YYYY-MM-DD-retro.md`; only `retro` writes it.
- Only `dispatch` changes implementation ticket state after publication, and only `qa` increments rework attempts.
- Tickets enter implementation only after the owner approves their granularity and blocking edges.
- Owner review follows final-spec review: `dispatch` sets the feature item to `needs-you` and outputs `READY_FOR_OWNER_REVIEW`; only an explicit owner approval may produce `READY_TO_MERGE` or close the item. Rejections are classified as an existing-scope defect, new scope, process issue, or default-branch drift/integration conflict. New scope enters `guide` as a separate intake; if it blocks the current delivery, `dispatch` marks the current item `waiting` with an explicit blocked-by note. A reopened defect goes `dispatch -> qa -> dev` with the approval-bound status commit. At a rework count of three, an explicit owner decision authorizes one more attempt with the count preserved. Another failed review circuits again.
- Owner review starts only when final-spec QA reports no `decision-required` finding. Any such finding first enters the same persisted decision gate.
- Merge authority: final-spec and owner approval bind the actual local default branch tip as Base. If origin is configured, fetch and verify its default tip is contained in the local branch before starting a merge. Persist approval, refs, the review pair and the planned follow-up on the item. `inspect-default-merge` recovers the same merge from the default branch's first-parent history by matching both parents and the reviewed tree. For a new merge, `merge-default` checks local data and runs the native merge on the approved default checkout, then verifies the reviewed parents and tree. Record the merge commit before `READY_TO_MERGE`. Without approval dispatch must not merge or modify the default branch, and it never pushes or rewrites history. Ref drift before a merge requires a fresh final-spec review and approval in the same workflow revision.
- External status projection is one-way and scoped to the dispatch `status-mirror` runner. The Owner Review entry projects `awaiting-owner-review` after a direct pass or after release of a final-spec decision. It binds the current review ID and requires the integration tip to match the reviewed head at each provider call. `done` requires the verified merge to remain on the local default branch. Provider failure persists `pending` and never rolls back local review, merge or item state. Report it to the owner and retry while the bound evidence remains valid.
- Owner replies: option labels are the canonical reply words. A bare approval maps to the recommended option; `dispatch` restates the mapping before acting and asks when no mapping is unique.
- If the owner requests a retro after approval, `dispatch -> retro` starts a process-only retrospective. Retro writes `.orca/<slug>/retro/YYYY-MM-DD-retro.md`, reports candidates to the owner, and returns control to the owner. Approved retro candidates enter through `guide`; the feature item closes only after retro completion or explicit skip.

## In-role verification

The four evidence-heavy skills run entirely in the owning role's existing harness session. No child agents, background agents, workers, or bots are launched for their evidence gathering.

- `orca-team-review`: `qa` performs separate Standards and Spec passes in the current session on the same verified commit pair.
- `orca-team-improve-architecture`: `architect` directly inspects bounded code paths and, when needed, compares interface options in separate working notes.
- `orca-team-research`: `research` directly checks independent primary-source claims.
- `orca-team-clarify`: `architect` directly verifies bounded facts that require substantial exploration.

The owning role reads files and runs read-only inspection commands directly in its current session. It verifies the evidence and owns decisions, tests, writes and handoffs. All cross-role work uses the configured handoff. Keep the work in the assigned repository and worktree. In every other skill, the owning bot carries out the work directly.

Verification commands required for a review or handoff must finish before the owning role ends its turn: run them synchronously or poll them in the same session until completion and record the observed exit status. Never leave required evidence on a background process and rely on a later notification, schedule, peer message, or wake to resume the workflow.

`qa` must invoke `/orca-team-review` before any manual acceptance work. Its final report must contain separate `## Standards` and `## Spec` headings with a finding count for each axis. Use `dispatch -> dev -> qa` for every implementation ticket. After the ticket graph is done, `dispatch -> qa -> dispatch` runs final-spec review and then the feature item enters owner review as `needs-you` / `READY_FOR_OWNER_REVIEW`. Only explicit owner approval may produce `READY_TO_MERGE`. If the owner requests a retro, `dispatch -> retro` reviews process only; approved candidates return through `guide` as new intake issues.
