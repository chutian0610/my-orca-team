---
name: "orca-team-workflow-dispatch"
description: "Resolve configured Orca Team workflow stages, conditional branches and role handoffs. Use at every cross-role boundary to select a transition and verify setup, sender, room, and delivery."
compatibility: "Requires Node.js 22+, Orca CLI, and orca-team-workflow-event alongside this skill in the same installed bundle."
---

# Orca Team workflow dispatch

The target repository's `.orca/docs/orca-workflow.json` defines stages, events, conditions and the next role. Read [workflow configuration](references/workflow.md) when configuring or troubleshooting a transition. The role SOUL owns the evidence, approval and side-effect rules for its handlers.

Use [scripts/handoff.mjs](scripts/handoff.mjs) from the installed dispatch skill. It loads message definitions from the sibling event skill. If either skill or the repository workflow is missing, stop and report the setup issue.

## Local ticket status bookkeeping

When the owning dispatch SOUL authorizes a local ticket status transition, use [scripts/ticket-state.mjs](scripts/ticket-state.mjs). It is not a general Git helper and never pushes:

```bash
node <dispatch-skill>/scripts/ticket-state.mjs commit-status \
  --repo <repository> \
  --slug <slug> \
  --ticket <ticket-file-token> \
  --from ready-for-agent \
  --to in-progress

node <dispatch-skill>/scripts/ticket-state.mjs commit-status \
  --repo <repository> \
  --slug <slug> \
  --ticket <ticket-file-token> \
  --from blocked \
  --to in-progress \
  --owner-approval <owner-approval-reference>
```

Hold the repository and slug dispatch lock across bookkeeping and item recovery. The script first requires the complete protocol-5 `.orca/docs/orca-setup.json` with `issueTracker: local` at `HEAD`. It only changes the exact `Status:` line in `.orca/<slug>/issues/<ticket-file-token>.md`, requires the integration branch `integrations/<slug>`, rejects any unrelated ticket-file drift, commits only that path, and returns the full commit SHA for the item record. Allowed transitions are `ready-for-agent -> in-progress`, `in-progress -> done`, `in-progress -> blocked`, owner-approved `done -> in-progress`, and owner-approved `blocked -> in-progress`. Entry to `in-progress` requires zero other active tickets. For `in-progress -> done`, pass `--reviewed-head <full-ticket-head-sha>` to bind the status change to the reviewed merge. For `blocked` or `done` reopening, pass `--owner-approval <owner-approval-reference>`. The bookkeeping commit binds that reference and a retry must supply the same reference. A new reopening requires a fresh approval.

For owner rework, QA runs `ticket-state.mjs verify-reopen --repo <repository> --slug <slug> --ticket <ticket-file-token> --commit <reopenCommit> --owner-approval <approvalRef>`. It checks the integration ref, exact status change and approval reference without writing. At a count of three, an owner decision explicitly authorizing one more attempt lets QA send `ticket.rework-requested` with count three and the bound `reopenCommit`. The next failed review circuits again.

## Local ticket graph and frontier

After the frontier entry gates pass, run [scripts/tickets.mjs](scripts/tickets.mjs) to inspect or select from a committed local ticket graph:

```bash
node <dispatch-skill>/scripts/tickets.mjs select \
  --repo <repository> \
  --slug <slug>
```

The command reads the complete protocol-5 setup gate and tickets at `HEAD`, requires `issueTracker: local`, validates exact `Status`, `Blocked by`, and `Rework attempts` fields, rejects missing or cyclic dependencies, and enforces the serial in-progress invariant. Ticket tokens use `NN-<token>`. `Blocked by` must be `None` or comma-separated ticket tokens such as `01-auth,02-schema`; titles are not dependency authority. `inspect` returns the graph and hash; `select` returns one `selectedTicket` with an `assign`, `wait-active`, `wait-dependencies`, `blocked`, or `final-review` action. Dispatch must not override a returned selection and must record the JSON result on the item.

## Delivery ledger

Before sending a prepared workflow handoff, persist its immutable route and body binding with [scripts/delivery-state.mjs](scripts/delivery-state.mjs) while holding the repository and slug lock:

```bash
node <dispatch-skill>/scripts/delivery-state.mjs prepare <repository> <slug> \
  --event-id <event-id> --stage <stage> --workflow-revision <sha256> \
  --recipient bot:<role> --sender <sending-role> --origin-room <room-id> \
  --target-chat <chat-id> --body-file <prepared.json>

node <dispatch-skill>/scripts/delivery-state.mjs mark-attempted <repository> <slug> <same binding options>
node <dispatch-skill>/scripts/delivery-state.mjs record-sent <repository> <slug> <same binding options> --orca-message-id <id>
node <dispatch-skill>/scripts/delivery-state.mjs confirm-not-sent <repository> <slug> <same binding options> --evidence <attempt-specific-orca-reconciliation>
node <dispatch-skill>/scripts/delivery-state.mjs inspect <repository> <slug> [--event-id <id>]
```

The body digest and full route—sender, origin room, recipient, workflow revision and target chat—bind retries to the exact prepared handoff. `mark-attempted` moves `prepared` or `confirmed-undelivered` to `attempt-unknown`. Call the transport only after `action: marked`. An accepted send is `recorded` with the Orca message ID. Reconcile an unknown attempt in Orca before recording delivery or confirming non-delivery. After `confirm-not-sent`, retry the original event with the same body and route. The ledger retains prior reconciliation evidence and requires fresh evidence for a subsequent attempt. `recorded` is terminal.

## Orca worktree reconciliation

Use [scripts/worktree.mjs](scripts/worktree.mjs) to validate the authoritative Orca listing before handing off, and to remove only the reconciled worktree after an authorized ticket merge:

```bash
node <dispatch-skill>/scripts/worktree.mjs reconcile \
  --repo <repository> --slug <slug> --ticket <ticket-file-token> \
  --worktree-id <id> --worktree-path <path>

node <dispatch-skill>/scripts/worktree.mjs remove \
  --repo <repository> --slug <slug> --ticket <ticket-file-token> \
  --worktree-id <id> --worktree-path <path>
```

Both commands require the dispatch lock, a complete protocol-5 local setup gate, and the full `NN-token` filename token. The branch for new work is `ticket/<NN>-<slug>`. Reuse a sole existing legacy `ticket/<NN-token>-<slug>` branch and its worktree. Report ambiguous branches or worktree matches to the owner. `reconcile` returns the JSON record and does not create worktrees. Before creation omit both ID and path; `available` returns the canonical branch when neither branch nor worktree exists. With a recorded ID and path, both must match the sole local worktree on the expected integration base.

Run `remove` with the recorded ID and path after verifying the ticket merge. It calls `orca worktree rm --delete-branch`, requires `removed: true`, and verifies the Orca listing and Git branch. On retry, `already-removed` means the worktree is absent from the authoritative listing. A surviving branch is reported as `preserved`; do not delete it separately.

## Ticket integration merge

Persist the accepted QA event, worktree, decisions and reviewed pair on the item before attempting the merge. Use [scripts/integration.mjs](scripts/integration.mjs) from the integration checkout under the same dispatch lock:

```bash
node <dispatch-skill>/scripts/integration.mjs inspect-ticket-merge \
  --repo <repository> --slug <slug> --ticket <ticket-file-token> \
  --base <integration-head-sha> --head <reviewed-ticket-head-sha>

node <dispatch-skill>/scripts/integration.mjs merge-ticket \
  --repo <repository> --slug <slug> --ticket <ticket-file-token> \
  --base <integration-head-sha> --head <reviewed-ticket-head-sha>
```

The read-only inspection reports `ready`, `already-merged`, or `already-done`. For `ready`, reconcile the worktree and run `fixed-point` on the ticket checkout with the actual ticket ref before calling `merge-ticket`. The merge runner verifies both refs, the integration checkout, a clean worktree and the reviewed diff. It checks for paths that would overwrite local data, including ignored files, before executing `git merge --no-ff --no-overwrite-ignore`. A retry recognizes the original merge by both parents and its tree, even after the ticket ref was removed. `already-done` also verifies the exact one-line status commit. Continue unfinished cleanup, status bookkeeping or decision handling from the original item intent before entering the frontier.

## Owner-approved default merge

During final-spec review use the local default branch ref and its tip as the reviewed base. Fetch origin when configured and verify its default tip is contained in the local default branch before requesting review or starting a merge. If it is missing from local history, ask the owner to synchronize the local default branch. Persist the owner approval and the bound merge intent on the item. Under the slug lock, inspect the original pair before any merge or drift handling:

```bash
node <dispatch-skill>/scripts/integration.mjs inspect-default-merge \
  --repo <repository> --slug <slug> --default-ref refs/heads/<default-branch> \
  --base <approved-base-sha> --head <approved-head-sha>

node <dispatch-skill>/scripts/integration.mjs merge-default \
  --repo <repository> --slug <slug> --default-ref refs/heads/<default-branch> \
  --base <approved-base-sha> --head <approved-head-sha>
```

- `ready`: run `fixed-point` from the integration checkout and check out the approved local branch with `git switch --no-overwrite-ignore` before running `merge-default`. The runner serializes writes with `<git-common-dir>/orca-dispatch-default-merge.lock`, rechecks the integration tip, clean worktree and local-data overwrite risk, then runs the native `git merge --no-ff --no-overwrite-ignore` on the approved default checkout. It verifies the resulting merge by first parent, second parent and reviewed tree before returning. If a stale lock cannot be safely recovered, report it and retain the intent.
- `already-merged`: resume the unfinished item actions using the returned merge SHA. Inspection recognizes the original merge on the approved branch's first-parent history, including after the branch advances. Record the merge commit before `READY_TO_MERGE`.
- `drifted`: invalidate the approval and request a fresh final-spec review. See [the workflow configuration reference](references/workflow.md) for the re-review route and compatibility with existing revisions.

## External status mirror

When the local intake adopted a canonical GitHub pointer, use [scripts/status-mirror.mjs](scripts/status-mirror.mjs) under the same repository/slug dispatch lock to project one of two durable local outcomes. Run `prepare` with a clean worktree. For `awaiting-owner-review`, check out the reviewed `integrations/<slug>` tip. For `done`, check out the bound local default branch containing the verified merge. The reviewed Head must contain exactly one canonical dated intake for the slug with the matching pointer. A `done` projection verifies the same intake at the merge commit too.

```bash
node <dispatch-skill>/scripts/status-mirror.mjs prepare <repository> <slug> \
  --event-id <final-spec-event-id> \
  --projection awaiting-owner-review \
  --source 'github:<owner>/<repo>#<number>' \
  --review-id <review-id> \
  --base-sha <Base SHA> \
  --head-sha <Head SHA>

node <dispatch-skill>/scripts/status-mirror.mjs prepare <repository> <slug> \
  --event-id <owner-approval-event-id> \
  --projection done \
  --source 'github:<owner>/<repo>#<number>' \
  --review-id <review-id> \
  --base-sha <Base SHA> \
  --head-sha <Head SHA> \
  --merge-commit <merge-commit-sha> \
  --approval <owner-decision-reference> \
  --default-ref refs/heads/<default-branch>
```

Then call the owner-configured provider while holding the lock:

```bash
node <dispatch-skill>/scripts/status-mirror.mjs sync <repository> <slug> \
  --event-id <event-id> \
  --provider-command <owner-configured-provider>
```

The provider receives exactly `github issue project <owner> <repository> <number> <projection> <event-id> <local-commit> <decision-ref>` as argv and must emit exactly `source`, `projection`, `externalState` and `evidence`; it must report `open` for `awaiting-owner-review` and `closed` for `done`. The ledger binds the local commit pair, owner approval or review ID, event ID and provider evidence. Before every provider call, the runner re-verifies the intake pointer and reviewed pair. For `awaiting-owner-review`, the integration tip must still equal the reviewed Head. For `done`, check both merge parents, the reviewed tree and the merge position on the default branch first-parent history. A failed re-verification or provider failure leaves the projection `pending`. Retry with the same event ID while the review remains current and the local evidence still holds. The next accepted final review uses its own review ID and event and supersedes a pending projection even when Base and Head are unchanged. Report pending mirrors to the owner, but never roll back final-spec acceptance, a verified default-branch merge, or item state because the projection failed.

## Workflow context

- Run `node <dispatch-skill>/scripts/handoff.mjs inspect-workflow <repository>` to validate the configuration and obtain its entry stage and revision. At new intake, guide records both with the correlation ID. At a first start directly authorized by the owner, resolve the stage in this configuration from the authorized handler and the approved records, then record it with the revision.
- Each accepted handoff returns `transition.stage`, `transition.handler` and `transition.revision`. Record this context with the owning intake or item when your role has write authority. Other roles can reconstruct it by revalidating the stored Orca handoff. For a continuation after an owner reply, failure or restart, recover the existing stage and revision from the relevant work record. Only a new workflow obtains a fresh revision.
- Use the handler returned by dispatch, and check its role-specific gates before acting. If the persisted workflow revision differs from the repository configuration, stop and report the drift for owner reconciliation.

## Spec revision write gate

Use [scripts/revision-state.mjs](scripts/revision-state.mjs) while holding the repository and slug lock at `<git-common-dir>/orca-dispatch-<slug>.lock`. Acquire it with an atomic `mkdir`, use the same lock from any linked worktree, and release it after the bounded operation. The command checks that the lock directory exists. The calling role owns the lock across the check and any authorized side effects. Release it before waiting for an owner reply.

- Dispatch runs `open REPO SLUG REQUEST_ID WORKFLOW_REVISION BASE_SHA` before delivery, using the prepared envelope's revision and base. Persist the item intent first. Replay must use the original binding, and retired IDs cannot be reopened.
- Architect runs `check REPO SLUG REQUEST_ID` under the lock immediately before each design write. The command verifies the request, pending cancellation, working workflow configuration, integration ref and checkout. Hold the lock across the write and its readback. Finish design writes before the owner commits them. To send the result, verify the approved committed changes and run `check-return REPO SLUG REQUEST_ID REVISION_SHA` under the lock. That command also accepts a descendant of the recorded base when it is the exact integration tip; the architect still verifies the owner's approval and change scope. Release the lock before sending the response.
- For explicit owner cancellation, dispatch verifies the source and binds the owner decision to the item, blocker and request, then runs `queue-cancel REPO SLUG REQUEST_ID ITEM_ID BLOCKER_EVENT_ID OWNER_DECISION_REF` **before** taking the lock. This atomically saves immutable evidence without the lock. Run `wait-lock REPO SLUG TIMEOUT_MS` in bounded intervals until `acquired` is true. On success the caller owns the returned lock directory and releases it after processing. On timeout keep the intent and retry in the same turn. If a stale lock cannot be safely recovered, report it and retain the intent. After lock acquisition or restart, use `pending-cancel REPO SLUG REQUEST_ID` and recheck the item, owner evidence and resume delivery before deciding cancellation.
- Dispatch runs `retire REPO SLUG REQUEST_ID completed|deferred|cancelled` under the same lock before advancing the item or acting on cancellation. Recheck the pending intent before advancing or delivering a resume. If delivery and cancellation overlap, check the actual delivery evidence under the lock. Use `inspect REPO SLUG` to reconcile the recorded item intent and current request after restart. An authorized cancellation before the request opens also retires that ID. A request already retired as completed or deferred stays closed if the delivery is later cancelled.

The record lives under the shared Git directory. It gates writes for the current request; the Orca item still owns the approvals, lifecycle and transport receipts.

## Send

1. Build and validate the event with `/orca-team-workflow-event`. Call `node <dispatch-skill>/scripts/handoff.mjs prepare <role> <origin-room> <stage> <revision> <event.json>`. Use the recorded stage and revision and get the origin room from the current Orca chat. The runner selects the transition and returns the exact recipient, subject and prepared `body`.
2. Use `orca bot chats --json` and `orca bot chats --bot <recipient> --json` to resolve the recipient's unique open chat in the source room. Use Home only when the request originated in Home. For ambiguity, have the owner identify the exact chat. Do not default to another room.
3. Persist the prepared `body` unchanged in a private JSON file and bind it in the delivery ledger before sending. Mark the attempt immediately before `node <dispatch-skill>/scripts/handoff.mjs send <role> <origin-room> <target-chat-id> <prepared.json>`. The runner revalidates the same route and sends the exact prepared body. Record the returned Orca message ID with the delivery ledger; record a confirmed failure only after reconciling the actual Orca record.
4. If delivery is uncertain, inspect the delivery ledger and reconcile the actual Orca record by the event ID in the subject. Keep the prepared body unchanged. Follow the recovery rules in the owning SOUL for waiting, recording the receipt or retrying after confirmed non-delivery.

## Receive

1. Read the actual sender, subject, Orca message ID and room from the delivery context. Write the received JSON body unchanged to a private file and call `node <dispatch-skill>/scripts/handoff.mjs accept <sender> <self-role> <subject> <origin-room> <orca-message-id> <prepared.json>`.
2. Continue only on successful validation. Reconcile old versions, ambiguous sender or room, changed configuration and setup mismatches with the owner. Evaluate tracker and artifact evidence and any authorization required by the returned handler. Recover or record the accepted stage and revision before taking side effects, and use existing evidence to avoid repeating a consumed effect.
3. A handoff transfers responsibility without acknowledgment. Persist progress in the owning artifact or item, and report in the current conversation.
