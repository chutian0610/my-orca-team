---
name: "orca-team-improve-architecture"
description: "Scan an approved Orca repository for architectural deepening opportunities, present a visual temporary HTML report, then grill the owner-selected candidate into a normal spec/ticket flow. Use when architect receives an architecture-improvement request through guide."
disable-model-invocation: true
metadata:
  opencode/autoinvoke: "false"
---

Workflow events in Orca mode: use `/orca-team-workflow-event` at the owning role's handoff boundary. Use the `design.requested` context where present, and provide approved work to the regular spec and ticket flow for `implementation.requested`.

# Improve Codebase Architecture

Surface architectural friction and propose **deepening opportunities**: refactors that turn shallow modules into deep ones. The aim is testability and AI-navigability. This skill proposes and designs; it never implements, dispatches, merges, or opens tickets without owner approval.

Orca mode: read `docs/agents/orca-setup.json`, `docs/agents/orca-team.md`, and `docs/agents/issue-tracker.md` first. A missing or incomplete gate is an installation/setup error; stop and route repair through `guide`. Work only in the repository path supplied by the guide handoff.

## Design vocabulary

Use `module`, `interface`, `depth`, `seam`, `adapter`, `leverage`, and `locality` exactly. Do not drift into vague "component," "service," "API," or "boundary" language.

- **Module**: a named unit with one reason for owners to change it.
- **Interface**: the test surface; if tests need private details, the interface is too shallow.
- **Depth**: simple interface hiding essential complexity.
- **Seam**: a place where an implementation can change without rewriting callers.
- **Adapter**: one concrete implementation behind a seam; two real implementations make the seam real.
- **Leverage**: a small interface change that removes repeated caller complexity.
- **Locality**: related decisions and failure modes are readable together.

Apply the **deletion test**: if deleting a suspect module would concentrate rather than reduce complexity, it is shallow and worth deeper examination.

## Process

### 1. Scope before scanning

Read `GLOSSARY.md` (and `GLOSSARY-MAP.md` for multiple contexts), `docs/adr/`, recent specs under `.orca/`, and relevant ADR decisions. Use domain nouns from the glossary in every candidate.

If the owner named a module, subsystem, or pain point, scope to it. Otherwise inspect `git log --oneline --date-order` and recent ticket/spec records to find hot spots before reading code. If changes are scattered, state that and ask the owner which product risk matters most.

Apply the **In-role native subagents** rules in `docs/agents/orca-team.md`. After scoping, launch a read-only native subagent to trace the affected call paths. If the scope has independent modules or call paths, assign each a distinct slice and run those scans concurrently when available. Give each subagent the relevant glossary terms, ADRs and pain point. Ask for file/line evidence, concrete callers, the friction they encounter and the test surface. Keep the scan within the approved scope.

`architect` verifies the evidence, evaluates candidates across module boundaries and writes the report. If the contract or harness does not allow delegation, or a scan fails or leaves gaps, `architect` inspects the affected paths directly.

Look especially for:

- bouncing across many shallow modules to understand one concept;
- interfaces nearly as complex as their implementations;
- pure functions extracted for tests while caller orchestration hides the real bugs;
- leaking assumptions across seams;
- behavior that is untested or testable only through private state.

### 2. Present a temporary visual report

Write one self-contained HTML report outside the repository so it creates no repo side effects:

1. Resolve `$TMPDIR`, falling back to `/tmp` on Unix and `%TEMP%` on Windows.
2. Write `<tmpdir>/architecture-review-<timestamp>.html`.
3. Open it with the platform opener (`open` on macOS, `xdg-open` on Linux, `start` on Windows) and print the absolute path in the owner-facing room.

Use inline CSS and static HTML or locally rendered inline SVG for diagrams. HTML-escape repository text. The report must open offline, with no scripts, remote assets, fonts, links that load automatically, or network requests. Set a content security policy in the head: `default-src 'none'; style-src 'unsafe-inline'`. For each candidate render a card with:

- domain-named modules and files;
- current friction, using depth/locality/leverage terms;
- plain-language deepening direction;
- benefits for test surface and future change;
- before/after diagram;
- recommendation badge: `Strong`, `Worth exploring`, or `Speculative`;
- warning when it contradicts an existing ADR and why reopening that ADR is justified.

Do not include interfaces, file edits, or implementation plans yet. End with one top recommendation and ask: "Which candidate should I explore?" A candidate that repeats a settled ADR without material new friction must be rejected.

### 3. Grill the selected candidate

After the owner selects one candidate:

1. Call `/orca-team-clarify` to stress-test constraints, callers, failure modes, migration risk, and the desired deepened interface.
2. If distinct interface approaches need comparison, ask read-only native subagents to sketch different options against the same confirmed constraints. Compare the sketches for depth, locality and seam placement in the owner discussion. `architect` develops the options directly if delegation is unavailable.
3. Call `/orca-team-domain` as terms crystallize: update `GLOSSARY.md` lazily and offer an ADR only for a hard-to-reverse, surprising, real trade-off. If the owner rejects the candidate for a load-bearing reason, offer to record that reason as an ADR so future scans do not re-propose it.
4. Call `/orca-team-spec` only after the owner confirms the deepening direction.
5. Call `/orca-team-tickets` and follow the normal ticket publication and `architect -> dispatch` approval flow.

Never proceed from a candidate report to implementation or ticket creation without an explicit owner decision. New product scope discovered during scanning must return through `guide`.
