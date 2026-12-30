---
name: "orca-team-spec"
description: "Synthesize design decisions and codebase context into an Orca spec under .orca/<slug>/spec/. Use when architect has clarified the request and can draft the technical spec."
disable-model-invocation: true
metadata:
  opencode/autoinvoke: "false"
---

Workflow events in Orca mode: use `/orca-team-workflow-event` at the owning role's handoff boundary. Produce the recorded spec path for `implementation.requested` after owner confirmation.

This skill takes the current conversation context and codebase understanding and produces a spec. Do NOT interview the user; just synthesize what you already know.

Read `docs/agents/orca-setup.json` first. If it is missing, malformed, or not `"status": "complete"`, stop and tell the user to run `/orca-team-setup`. Also read `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md`, and `docs/agents/orca-team.md`.

If `docs/agents/orca-team.md` exists, do not send the completed spec to dispatch yourself. That is the architect's role boundary; it publishes the ticket graph, gets owner approval, and then hands off.

## Process

1. Explore the repo to understand the current state of the codebase, if you haven't already. Use the project's domain glossary vocabulary throughout the spec, and respect any ADRs in the area you're touching.

2. Sketch out the seams at which you're going to test the feature. Existing seams should be preferred to new ones. Use the highest seam possible. If new seams are needed, propose them at the highest point you can. The fewer seams across the codebase, the better - the ideal number is one.

Check with the user that these seams match their expectations.

3. Write the spec using the template below. Save it at `.orca/<slug>/spec/YYYY-MM-DD-<slug>.md`; local intake issues remain separate from implementation tickets.

<spec-template>

## Problem Statement

The problem that the user is facing, from the user's perspective.

## Solution

The solution to the problem, from the user's perspective.

## User Stories

A LONG, numbered list of user stories. Each user story should be in the format of:

1. As an <actor>, I want a <feature>, so that <benefit>

<user-story-example>
1. As a mobile bank customer, I want to see balance on my accounts, so that I can make better informed decisions about my spending
</user-story-example>

This list of user stories should be extremely extensive and cover all aspects of the feature.

## Implementation Decisions

A list of implementation decisions that were made. This can include:

- The modules that will be built/modified
- The interfaces of those modules that will be modified
- Technical clarifications from the developer
- Architectural decisions
- Schema changes
- API contracts
- Specific interactions

Do NOT include specific file paths or code snippets. They may end up being outdated very quickly.

Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it within the relevant decision and note briefly that it came from a prototype. Trim to the decision-rich parts, not a working demo, just the important bits.

## Testing Decisions

A list of testing decisions that were made. Include:

- A description of what makes a good test (only test external behavior, not implementation details)
- Which modules will be tested
- Prior art for the tests (i.e. similar types of tests in the codebase)

## Out of Scope

A description of the things that are out of scope for this spec.

## External wiring ownership

Inventory every external trigger or activation point: cron/scheduler, webhook, OAuth/provider callback, message queue, DNS/domain, deployment/runtime trigger, and third-party API activation. Each row must name the owning ticket and the verifiable acceptance evidence. Write `None` only when the feature truly has no external wiring. Do not leave wiring deferred, ambiguous, or assigned to "deployment" without a ticket.

## Further Notes

Any further notes about the feature.

</spec-template>
