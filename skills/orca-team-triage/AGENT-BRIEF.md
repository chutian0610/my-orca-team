# Writing Agent Briefs

An agent brief is a local `## Agent Brief` section in an intake issue under `.orca/intake/`. It is written when the issue moves to `ready-for-agent`; it is the contract an AFK agent works from. The original source body and discussion are context only.

## Principles

### Durability over precision

The issue may stay ready for days or weeks. Describe interfaces, types, behavioral contracts, and testable outcomes. Do not rely on file paths or line numbers that will go stale.

### Behavioral, not procedural

Describe what the system should do, not how the agent must explore it.

- **Good:** "The `SkillConfig` type accepts an optional `schedule` field with a cron expression."
- **Bad:** "Open `src/config.ts` and edit the parser."

### Complete acceptance criteria

Every criterion must be independently testable without assuming the agent saw this conversation.

### Explicit scope boundaries

State adjacent behavior that must not change and decisions already made by the owner.

## Template

```markdown
## Agent Brief

**Category:** bug / enhancement
**Summary:** one-line description of what needs to happen

**Current behavior:**
Describe the broken or status-quo behavior.

**Desired behavior:**
Describe the required behavior, edge cases, and error conditions.

**Key interfaces:**
- `TypeName`: what needs to change and why
- `functionName()` return type: what it currently returns vs what it should return

**Acceptance criteria:**
- [ ] Specific, testable criterion 1
- [ ] Specific, testable criterion 2

**Out of scope:**
- Adjacent behavior that must not change
```

## Quality bar

Reject a brief that only says "fix the triage bug." A useful brief names the broken behavior, desired outcome, affected contract, testable criteria, and boundaries. If those are unknown, keep the issue in `needs-info` or continue clarification.
