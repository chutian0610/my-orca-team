---
name: "orca-team-workflow-dispatch"
description: "Resolve configured Orca Team workflow stages, conditional branches and role handoffs. Use at every cross-role boundary to select a transition and verify setup, sender, room, and delivery."
compatibility: "Requires Node.js 22+, Orca CLI, and orca-team-workflow-event alongside this skill in the same installed bundle."
---

# Orca Team workflow dispatch

The target repository's `docs/agents/orca-workflow.json` defines stages, events, conditions and the next role. Read [workflow configuration](references/workflow.md) when configuring or troubleshooting a transition. The role SOUL owns the evidence, approval and side-effect rules for its handlers.

Use [scripts/handoff.mjs](scripts/handoff.mjs) from the installed dispatch skill. It loads message definitions from the sibling event skill. If either skill or the repository workflow is missing, stop and report the setup issue.

## Workflow context

- Run `node <dispatch-skill>/scripts/handoff.mjs inspect-workflow <repository>` to validate the configuration and obtain its entry stage and revision. At new intake, guide records both with the correlation ID. At a first start directly authorized by the owner, resolve the stage in this configuration from the authorized handler and the approved records, then record it with the revision.
- Each accepted handoff returns `transition.stage`, `transition.handler` and `transition.revision`. Record this context with the owning intake or item when your role has write authority. Other roles can reconstruct it by revalidating the stored Orca handoff. For a continuation after an owner reply, failure or restart, recover the existing stage and revision from the relevant work record. Only a new workflow obtains a fresh revision.
- Use the handler returned by dispatch, and check its role-specific gates before acting. If the persisted workflow revision differs from the repository configuration, stop and report the drift for owner reconciliation.

## Send

1. Build and validate the event with `/orca-team-workflow-event`. Call `node <dispatch-skill>/scripts/handoff.mjs prepare <role> <origin-room> <stage> <revision> <event.json>`. Use the recorded stage and revision and get the origin room from the current Orca chat. The runner selects the transition and returns the exact recipient, subject and prepared `body`.
2. Use `orca bot chats --json` and `orca bot chats --bot <recipient> --json` to resolve the recipient's unique open chat in the source room. Use Home only when the request originated in Home. For ambiguity, have the owner identify the exact chat. Do not default to another room.
3. Persist the prepared `body` unchanged in a private JSON file and record the event ID, stage, workflow revision and target chat before sending. Call `node <dispatch-skill>/scripts/handoff.mjs send <role> <origin-room> <target-chat-id> <prepared.json>`. The runner revalidates the same route and sends the exact prepared body. Pass every argument separately and persist the Orca message ID.
4. If delivery is uncertain, reconcile the actual Orca record by the event ID in the subject. Keep the prepared body unchanged. Follow the recovery rules in the owning SOUL for waiting, recording the receipt or retrying after confirmed non-delivery.

## Receive

1. Read the actual sender, subject, Orca message ID and room from the delivery context. Write the received JSON body unchanged to a private file and call `node <dispatch-skill>/scripts/handoff.mjs accept <sender> <self-role> <subject> <origin-room> <orca-message-id> <prepared.json>`.
2. Continue only on successful validation. Reconcile old versions, ambiguous sender or room, changed configuration and setup mismatches with the owner. Evaluate tracker and artifact evidence and any authorization required by the returned handler. Recover or record the accepted stage and revision before taking side effects, and use existing evidence to avoid repeating a consumed effect.
3. A handoff transfers responsibility without acknowledgment. Persist progress in the owning artifact or item, and report in the current conversation.
