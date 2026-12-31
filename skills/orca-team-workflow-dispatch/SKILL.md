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
```

The script only changes the exact `Status:` line in `.orca/<slug>/issues/<ticket-file-token>.md`, requires the integration branch `integrations/<slug>`, rejects any unrelated ticket-file drift, commits only that path, and returns the full commit SHA for the item record. Allowed transitions are `ready-for-agent -> in-progress`, `in-progress -> done`, `in-progress -> blocked`, and owner-approved `done -> in-progress`. For `in-progress -> done`, pass `--reviewed-head <full-ticket-head-sha>`; the script binds the commit to the reviewed merge and recognizes its own retry after a lost reply. Setup contracts, specs, ticket bodies, dependency edges, intake artifacts, ADRs, and business code still go through their normal owner or role gates.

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
3. Persist the prepared `body` unchanged in a private JSON file and record the event ID, stage, workflow revision and target chat before sending. Call `node <dispatch-skill>/scripts/handoff.mjs send <role> <origin-room> <target-chat-id> <prepared.json>`. The runner revalidates the same route and sends the exact prepared body. Pass every argument separately and persist the Orca message ID.
4. If delivery is uncertain, reconcile the actual Orca record by the event ID in the subject. Keep the prepared body unchanged. Follow the recovery rules in the owning SOUL for waiting, recording the receipt or retrying after confirmed non-delivery.

## Receive

1. Read the actual sender, subject, Orca message ID and room from the delivery context. Write the received JSON body unchanged to a private file and call `node <dispatch-skill>/scripts/handoff.mjs accept <sender> <self-role> <subject> <origin-room> <orca-message-id> <prepared.json>`.
2. Continue only on successful validation. Reconcile old versions, ambiguous sender or room, changed configuration and setup mismatches with the owner. Evaluate tracker and artifact evidence and any authorization required by the returned handler. Recover or record the accepted stage and revision before taking side effects, and use existing evidence to avoid repeating a consumed effect.
3. A handoff transfers responsibility without acknowledgment. Persist progress in the owning artifact or item, and report in the current conversation.
