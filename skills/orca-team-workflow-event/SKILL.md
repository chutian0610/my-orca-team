---
name: "orca-team-workflow-event"
description: "Build and validate structured Orca Team handoff events. Use for shared envelope fields, event IDs, tracker-specific payloads, and event references from any Orca Team workflow skill."
compatibility: "Requires Node.js 22+ to generate event IDs and validate event JSON."
---

# Orca Team workflow events

Use the [common envelope](references/envelope.md) and open `references/events/<type>.json` directly from this skill root, substituting the exact event `type`, for example [ticket.assigned](references/events/ticket.assigned.json). The role that owns the underlying decision or artifact supplies its data. Validate the target repository's `docs/agents/orca-setup.json` and configured tracker before using issue data.

1. Preserve `correlationId`, repository, slug, origin room and tracker from the current work. The first handoff creates the correlation ID and records it with the intake or work item.
2. Generate a fresh `eventId` with `node <event-skill>/scripts/message.mjs new-id` for a new transition. Preserve that ID and the original event data when reconciling or retrying the same delivery.
3. Write the envelope and payload as JSON in a private file. Run `node <event-skill>/scripts/message.mjs validate <event.json>`. Read any missing fields from the authoritative record. Treat unknown or contradictory data as a stop, and omit optional artifact paths that do not exist.
4. For bot-to-bot delivery or acceptance, invoke `/orca-team-workflow-dispatch`. Before dispatch, review or merge side effects, run `/orca-team-workflow-gate` for the owning role's read-only precondition. In an internal clarification, design, testing or reporting step, apply the event reference only when entering or leaving a handoff boundary.
