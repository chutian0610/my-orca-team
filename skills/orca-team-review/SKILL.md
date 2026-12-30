---
name: "orca-team-review"
description: "Review one Orca ticket or the completed spec integration along two axes: Standards (does the code follow the repo's standards?) and Spec (does it match the ticket/spec?). Assign each axis to a separate native subagent and verify both reports in qa. Use for ticket or final-spec review."
---

Workflow events in Orca mode: use `/orca-team-workflow-event` at the owning role's handoff boundary. Consumes `ticket.review-requested`, `ticket.owner-rework-requested`, or `final-spec.requested`. Supply the required dual-axis evidence and outcome fields for the role's review result.

Two-axis review of the changes since an explicit fixed point:

- **Standards**: does the code conform to this repo's documented coding standards?
- **Spec**: does the code faithfully implement the originating issue / spec?

Read `docs/agents/orca-setup.json` first. If it is missing, malformed, or not `"status": "complete"`, stop and tell the user to run `/orca-team-setup`.

`docs/agents/orca-team.md` is authoritative. Follow its **In-role native subagents** rules. `qa` owns ticket review and final-spec review. The scope in `final-spec` mode is the whole integrated feature.

## Process

### 1. Pin the fixed point

In an Orca handoff require full commit object IDs in `Base SHA` and `Head SHA`. For ticket review these identify the integration and ticket tips. For final-spec review they identify the default and integration tips. Run `/orca-team-workflow-gate` `fixed-point` with both commit IDs and the corresponding `--base-ref` / `--head-ref` values. The shared gate verifies ref bindings, HEAD, a clean worktree including untracked files, ancestry, and a non-empty diff. Stop on drift, a dirty tree, missing commits or an empty diff. Never discard local changes to pass this check.

If the base is not an ancestor of the head (`git merge-base --is-ancestor "$base_sha" "$head_sha"`), report drift to dispatch for integration and a new review.

Review the committed changes with `git diff "$base_sha...$head_sha"` and list commits with `git log --oneline "$base_sha..$head_sha"`. Run tests on that clean head, recheck the refs and tree before reporting, and include both full IDs in the result. Any test-only commit added during ticket QA needs a fresh review and test run at the new head.

For a standalone interactive review, resolve the requested fixed point and HEAD once. If the user requests review of uncommitted changes, label that report as a working-tree review. It cannot approve a ticket or spec integration.

### 2. Identify the spec source

Look for the originating spec, in this order:

1. `Review模式: ticket`: infer ticket scope from `ticket.review-requested` or `ticket.owner-rework-requested`. Resolve the ticket reference using `docs/agents/issue-tracker.md`.
2. `Review模式: final-spec`: infer final-spec scope from `final-spec.requested` and use the feature spec supplied by dispatch.
3. A path the user passed as an argument.
4. A spec file under `.orca/<slug>/spec/` matching the branch name or feature.
5. If nothing is found, ask the user where the spec is. If they say there isn't one, skip the Spec pass and report "no spec available".

### 3. Identify the standards sources

Search the repo for every file that documents how code should be written. When `CODING_STANDARDS.md` or `CONTRIBUTING.md` exists, it must be on the list.

On top of whatever the repo documents, the Standards axis always carries the **smell baseline** below: a fixed set of Fowler code smells (_Refactoring_, ch.3) that applies even when a repo documents nothing. Two rules bind it:

- **The repo overrides.** A documented repo standard always wins; where it endorses something the baseline would flag, suppress the smell.
- **Always a judgement call.** Each smell is a labelled heuristic ("possible Feature Envy"), never a hard violation. Like any standard here, skip anything tooling already enforces.

Each smell reads *what it is* → *how to fix*; match it against the diff:

- **Mysterious Name**: a function, variable, or type whose name doesn't reveal what it does or holds. → rename it; if no honest name comes, the design's murky.
- **Duplicated Code**: the same logic shape appears in more than one hunk or file in the change. → extract the shared shape, call it from both.
- **Feature Envy**: a method that reaches into another object's data more than its own. → move the method onto the data it envies.
- **Data Clumps**: the same few fields or params keep travelling together (a type wanting to be born). → bundle them into one type, pass that.
- **Primitive Obsession**: a primitive or string standing in for a domain concept that deserves its own type. → give the concept its own small type.
- **Repeated Switches**: the same `switch`/`if`-cascade on the same type recurs across the change. → replace with polymorphism, or one map both sites share.
- **Shotgun Surgery**: one logical change forces scattered edits across many files in the diff. → gather what changes together into one module.
- **Divergent Change**: one file or module is edited for several unrelated reasons. → split so each module changes for one reason.
- **Speculative Generality**: abstraction, parameters, or hooks added for needs the spec doesn't have. → delete it; inline back until a real need shows.
- **Message Chains**: long `a.b().c().d()` navigation the caller shouldn't depend on. → hide the walk behind one method on the first object.
- **Middle Man**: a class or function that mostly just delegates onward. → cut it, call the real target direct.
- **Refused Bequest**: a subclass or implementer that ignores or overrides most of what it inherits. → drop the inheritance, use composition.

### 4. Run both review passes

Launch one read-only native subagent per axis in a fresh context. When step 2 establishes that no spec is available, launch only Standards and record the skipped Spec pass. Start both before waiting when the harness supports concurrent launches. Give each the same repository and worktree, full Base SHA and Head SHA, and diff command, along with only its own brief and sources. Supply the committed diff and commit list from step 1 if the subagent cannot run read-only Git commands. Ask each to return its reviewed commit pair, coverage and findings with file/line evidence. Keep the briefs and results separate so either pass can reach its own conclusion. Do not collapse the axes into a single acceptance, browser, implementation-quality, or test summary.

If the contract does not permit delegation, the native tool is unavailable, or a subagent fails or returns incomplete evidence, `qa` performs the affected axis directly in a separate pass on the same commit pair. A failed or missing report never counts as an empty findings list. If the worktree or refs drift, invalidate the evidence and follow the fixed-point checks in step 1.

**Standards pass** should include:

- The reviewed commit pair, diff command and commit list.
- The list of standards-source files found in step 3, plus the smell baseline from step 3.
- The brief: "Report, per file/hunk where relevant, (a) every place the diff violates a documented standard: cite the standard (file + the rule); and (b) any baseline smell you spot: name it and quote the hunk. Distinguish hard violations from judgement calls: documented-standard breaches can be hard, but baseline smells are always judgement calls, and a documented repo standard overrides the baseline. Skip anything tooling enforces."

**Spec pass** should include:

- The reviewed commit pair, diff command and commit list.
- The path or fetched contents of the spec.
- In ticket mode: "Report: (a) requirements the spec asked for that are missing or partial; (b) behaviour in the diff that wasn't asked for (scope creep); (c) requirements that look implemented but where the implementation looks wrong. Quote the spec line for each finding."
- In final-spec mode, additionally compare every acceptance criterion in the whole feature spec, then check cross-ticket seams: shared data contracts, state transitions, navigation, persistence, feature interactions, accumulated regressions, external wiring ownership, and behavior that passes one ticket but breaks another.

### 5. Aggregate

`qa` verifies the commit pair, coverage and cited evidence and owns the final findings and outcome. Present the verified results under `## Standards` and `## Spec` headings. Each heading must state its finding count, even when that count is `0`. Do **not** merge or rerank findings across axes (see _Why two axes_). A review is invalid without both headings and both counts.

Classify every finding as one of `blocking`, `decision-required`, or `non-blocking`:

- `blocking` violates the reviewed ticket/spec/standard and prevents acceptance of the reviewed Head.
- `decision-required` does not invalidate the reviewed Head, but a cross-ticket scope, contract, deployment-ownership, external-system wiring owner, or ticket-graph ambiguity cannot safely be resolved during implementation. Name the exact owner question and every affected ticket.
- `non-blocking` is an observation that requires no owner decision before later dispatches.

End with a one-line summary per axis using `blocking=N；decision-required=N；non-blocking=N`, including zeroes. In Orca handoffs, QA maps any `decision-required` findings to `Owner决策需求` with the question and blocked ticket set. Don't pick a single winner across axes: that's the reranking the separation exists to prevent.

In Orca `final-spec` mode, `qa` also persists this report to `.orca/<slug>/reports/YYYY-MM-DD-final-spec.md`, including the reviewed Base/Head SHA, all severity classes, decision-required questions and affected tickets, non-blocking leftovers, acceptance evidence and command results, and returns the path in its handoff. A passing and a failing review both persist it.

## Why two axes

A change can pass one axis and fail the other:

- Code that follows every standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked but breaks the project's conventions → **Spec pass, Standards fail.**

Reporting them separately stops one axis from masking the other.
