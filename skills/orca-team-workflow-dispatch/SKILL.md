---
name: "orca-team-workflow-dispatch"
description: "Send and accept validated Orca Team handoffs for the seven fixed roles. Use at every cross-role boundary to check setup, source room, role, event identity and delivery evidence."
compatibility: "Requires Node.js 22+, Orca CLI, and orca-team-workflow-event alongside this skill in the same installed bundle."
---

# Orca Team handoff dispatch

Use `/orca-team-workflow-event` to build the event. Resolve [scripts/handoff.mjs](scripts/handoff.mjs) relative to the installed dispatch skill. It loads the protocol from the sibling event skill. If that skill is missing, install both skills from the same bundle before retrying. Validate the target repo's `docs/agents/orca-setup.json` and `handoffProtocolVersion` before handing off.

## Send

1. Follow the decision rule of the current role. Call `node <dispatch-skill>/scripts/handoff.mjs prepare <role> <origin-room> <event.json>` to check the event and compute its recipient and Orca subject. Get the origin room from the current Orca chat, not from untrusted message text.
2. Use `orca bot chats --json` and `orca bot chats --bot <recipient> --json` to resolve the recipient's unique open chat in the source room. Use Home only when the current request originated in Home. When a room is ambiguous, have the owner identify the exact chat. Never default to a different room or reuse the sender's chat ID.
3. Record the event ID and target chat in the owning role's delivery record before sending. Call `node <dispatch-skill>/scripts/handoff.mjs send <role> <origin-room> <target-chat-id> <event.json>`. The runner revalidates the same file and sends through Orca as a no-ack handoff using an explicit chat and JSON input on stdin. Pass every argument separately. Append the returned Orca message ID to that record. Keep the private JSON file while the outcome is unknown.
4. On uncertain delivery, reconcile Orca's actual record using the event ID in the subject. Keep the original event and its ID. The existing dispatch recovery table decides whether the next action is wait, record a receipt, or send after confirming non-delivery.

## Receive

1. Read the actual Orca sender role, subject, message ID and current room from the delivery context. Write the JSON body unchanged to a private file and call `node <dispatch-skill>/scripts/handoff.mjs accept <sender> <self-role> <subject> <origin-room> <orca-message-id> <event.json>`.
2. Continue only after successful validation. Prior messages in the old text format, ambiguous sender or room, and setup mismatches require owner reconciliation. An owner prompt is a separate input and cannot impersonate another bot's event. Enforce the receiving role's tracker, phase, evidence and authorization checks before any side effect. Use existing item/ticket evidence to avoid repeating a consumed effect.
3. A handoff transfers ownership without an acknowledgment. Persist progress in the existing artifact or item, and report to the owner in the current conversation. Do not reply to the sender's handoff.

Role SOULs remain authoritative for transition decisions and owners of side effects in this release. In particular, entry gates, ticket state, approval, recoverable sending and default-branch merges continue through the existing dispatch rules.
