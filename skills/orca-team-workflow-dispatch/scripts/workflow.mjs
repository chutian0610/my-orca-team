import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const workflowPath = ".orca/docs/orca-workflow.json";
export const defaultWorkflow = new URL("../assets/orca-workflow.json", import.meta.url);

// Role capabilities describe the actions already implemented in SOUL. The repository
// workflow chooses stage IDs, transitions and branches among these capabilities.
const handlers = {
  intake: { role: "guide", emits: ["design.requested", "research.requested"] },
  research: { role: "research", accepts: ["research.requested"], emits: ["research.completed"] },
  "research-return": { role: "guide", accepts: ["research.returned"], emits: ["research.requested"] },
  "research-followup": { role: "guide", accepts: ["research.completed"], emits: ["design.requested"] },
  "research-decision": { role: "guide", accepts: ["research.completed"], emits: ["design.requested"] },
  design: { role: "architect", accepts: ["design.requested", "research.completed"], emits: ["research.returned", "implementation.requested"] },
  frontier: { role: "dispatch", accepts: ["implementation.requested", "ticket.review-passed"], emits: ["ticket.assigned", "final-spec.requested"] },
  implementation: { role: "dev", accepts: ["ticket.assigned", "ticket.rework-requested", "ticket.resumed"], emits: ["ticket.review-requested", "ticket.spec-blocked"] },
  "spec-blocked": { role: "dispatch", accepts: ["ticket.spec-blocked"], emits: ["design.revision-requested"] },
  "design-revision": { role: "architect", accepts: ["design.revision-requested"], emits: ["design.revision-completed", "design.revision-deferred"] },
  "design-resolved": { role: "dispatch", accepts: ["design.revision-completed"], emits: ["ticket.resumed"] },
  "design-deferred": { role: "dispatch", accepts: ["design.revision-deferred"], emits: ["design.revision-requested"] },
  "ticket-review": { role: "qa", accepts: ["ticket.review-requested", "ticket.owner-rework-requested"], emits: ["ticket.rework-requested", "ticket.review-passed", "ticket.circuit-broken"] },
  "ticket-decision": { role: "dispatch", accepts: ["ticket.review-passed"], emits: ["ticket.assigned", "final-spec.requested"] },
  "ticket-blocked": { role: "dispatch", accepts: ["ticket.circuit-broken"], emits: ["ticket.owner-rework-requested"] },
  "final-review": { role: "qa", accepts: ["final-spec.requested"], emits: ["final-spec.completed"] },
  "final-blocked": { role: "dispatch", accepts: ["final-spec.completed"], emits: ["ticket.owner-rework-requested", "final-spec.requested"] },
  "final-decision": { role: "dispatch", accepts: ["final-spec.completed"], emits: ["ticket.owner-rework-requested", "retro.requested", "final-spec.requested"] },
  "owner-review": { role: "dispatch", accepts: ["final-spec.completed"], emits: ["ticket.owner-rework-requested", "retro.requested", "final-spec.requested"] },
  retro: { role: "retro", accepts: ["retro.requested"] },
};
const stageName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const conditionField = /^payload\.[a-zA-Z][a-zA-Z0-9-]*(?:\.[a-zA-Z][a-zA-Z0-9-]*)*$/;
const has = (value, key) => Object.hasOwn(value, key);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const fields = (value, required, optional = []) => object(value) && required.every((key) => has(value, key)) &&
  Object.keys(value).every((key) => required.includes(key) || optional.includes(key));

function need(condition, message) {
  if (!condition) throw new Error(message);
}

function validateCondition(condition, definition) {
  need(fields(condition, ["field", "op", "value"]) && typeof condition.field === "string" &&
    conditionField.test(condition.field), "condition must name a field under payload");
  const [, top, ...nested] = condition.field.split(".");
  const kind = [definition.required, definition.optional, definition.localRequired]
    .find((section) => section && has(section, top))?.[top];
  const nestedFields = {
    findings: ["blocking", "decision-required", "non-blocking"],
    worktree: ["id", "path", "branch"],
    artifacts: ["length"],
    texts: ["length"],
    tickets: ["length"],
    decisions: ["length"],
  };
  need(kind && (nested.length === 0 || (nested.length === 1 && nestedFields[kind]?.includes(nested[0]))),
    `unknown condition field: ${condition.field}`);
  const { op, value } = condition;
  const scalar = ["string", "boolean", "number"].includes(typeof value) || value === null;
  need(((op === "eq" || op === "ne") && scalar) || (op === "gt" && Number.isFinite(value)) ||
    (op === "exists" && typeof value === "boolean"), `invalid condition operator or value: ${condition.field}`);
}

const revisionEvents = [
  "ticket.spec-blocked", "design.revision-requested", "design.revision-completed",
  "design.revision-deferred", "ticket.resumed",
];

function conditionsCanOverlap(left, right) {
  const byField = new Map();
  for (const condition of [...left, ...right]) {
    if (!byField.has(condition.field)) byField.set(condition.field, []);
    byField.get(condition.field).push(condition);
  }
  return [...byField.values()].every((conditions) => {
    const canBeMissing = conditions.every(({ op, value }) => op === "exists" && value === false);
    if (canBeMissing) return true;
    if (conditions.some(({ op, value }) => op === "exists" && value === false)) return false;
    if (!conditions.some(({ op }) => op === "eq")) return true;

    const fixed = conditions.find(({ op }) => op === "eq").value;
    return conditions.every((condition) => matchesValue(condition, fixed));
  });
}

function validateRevisionRoutes(transitions) {
  const revisionRules = transitions.filter(({ event }) => revisionEvents.includes(event));
  const visited = new Set();
  const destinations = (stage, event) => {
    const rule = transitions.find((entry) => entry.from === stage && entry.event === event);
    need(rule?.branches.some(({ when }) => !when), `spec revision requires a default route for ${stage} + ${event}`);
    const guarded = rule.branches.filter(({ when }) => when);
    for (const [index, branch] of guarded.entries()) {
      need(!guarded.slice(index + 1).some((other) => conditionsCanOverlap(branch.when, other.when)),
        `spec revision has overlapping branches for ${stage} + ${event}`);
    }
    visited.add(rule);
    return rule.branches.map(({ to }) => to);
  };

  for (const { from: implementation } of revisionRules.filter(({ event }) => event === "ticket.spec-blocked")) {
    destinations(implementation, "ticket.review-requested");
    for (const blocked of destinations(implementation, "ticket.spec-blocked")) {
      for (const design of destinations(blocked, "design.revision-requested")) {
        for (const resolved of destinations(design, "design.revision-completed")) {
          need(destinations(resolved, "ticket.resumed").every((stage) => stage === implementation),
            `spec revision must resume its originating implementation stage: ${implementation}`);
        }
        for (const deferred of destinations(design, "design.revision-deferred")) {
          need(destinations(deferred, "design.revision-requested").every((stage) => stage === design),
            `spec revision must retry its originating design stage: ${design}`);
        }
      }
    }
  }
  need(revisionRules.every((rule) => visited.has(rule)), "spec revision configuration contains routes outside a complete loop");
}

export function validateWorkflow(config, catalog) {
  need(fields(config, ["version", "entry", "stages", "transitions"]) && config.version === 1 &&
    object(config.stages) && Array.isArray(config.transitions) && config.transitions.length > 0,
  "workflow requires version 1, entry, stages and transitions");

  for (const [stage, def] of Object.entries(config.stages)) {
    need(stageName.test(stage) && fields(def, ["role", "handler"]) && typeof def.handler === "string" &&
      has(handlers, def.handler) && handlers[def.handler].role === def.role, `invalid stage role or handler: ${stage}`);
  }
  need(typeof config.entry === "string" && has(config.stages, config.entry) &&
    config.stages[config.entry].handler === "intake", "entry must be a guide intake stage");

  const rules = new Set();
  for (const rule of config.transitions) {
    need(fields(rule, ["from", "event", "branches"]) && typeof rule.from === "string" &&
      has(config.stages, rule.from) && catalog.has(rule.event) && Array.isArray(rule.branches) &&
      rule.branches.length > 0, "invalid workflow transition");
    const source = config.stages[rule.from];
    const definition = catalog.get(rule.event);
    const key = `${rule.from}:${rule.event}`;
    need(!rules.has(key), `duplicate workflow transition: ${key}`);
    rules.add(key);
    need(handlers[source.handler].emits?.includes(rule.event), `${source.handler} cannot emit ${rule.event}`);
    let fallback = false;
    for (const branch of rule.branches) {
      need(fields(branch, ["to"], ["when"]) && typeof branch.to === "string" && has(config.stages, branch.to),
        `undefined destination stage: ${key}`);
      const target = config.stages[branch.to];
      need(target.role !== source.role && handlers[target.handler].accepts?.includes(rule.event),
        `${target.handler} cannot receive ${rule.event} from ${source.role}`);
      if (has(branch, "when")) {
        need(Array.isArray(branch.when) && branch.when.length > 0, `empty condition list: ${key}`);
        for (const condition of branch.when) validateCondition(condition, definition);
      } else {
        need(!fallback, `multiple fallback branches: ${key}`);
        fallback = true;
      }
    }
  }
  validateRevisionRoutes(config.transitions);
  return config;
}

export function loadWorkflow(repo, catalog) {
  let source;
  try {
    source = readFileSync(join(repo, workflowPath), "utf8");
  } catch (error) {
    throw new Error(`Cannot read ${workflowPath}: ${error.code}. Run /orca-team-setup.`, { cause: error });
  }
  let config;
  try {
    config = validateWorkflow(JSON.parse(source), catalog);
  } catch (error) {
    throw new Error(`Invalid ${workflowPath}: ${error.message}`, { cause: error });
  }
  const revision = createHash("sha256").update(source).digest("hex");
  return { config, revision };
}

function matchesCondition(condition, message) {
  let actual = message;
  for (const key of condition.field.split(".")) {
    if (actual === null || typeof actual !== "object" || !has(actual, key)) {
      return condition.op === "exists" && condition.value === false;
    }
    actual = actual[key];
  }
  return matchesValue(condition, actual);
}

function matchesValue(condition, actual) {
  if (condition.op === "exists") return condition.value === true;
  if (condition.op === "eq") return actual === condition.value;
  if (condition.op === "ne") return actual !== condition.value;
  return typeof actual === "number" && actual > condition.value;
}

function enforceDecisionGate(message, handler) {
  const { type, payload } = message;
  if (type === "research.completed" && payload.needsOwnerDecision) {
    need(handler === "research-decision", "research requiring an owner decision must go to guide");
  }
  if (type === "ticket.review-passed" && payload.decisions.length > 0) {
    need(handler === "ticket-decision", "ticket review with pending decisions must enter the decision gate");
  }
  if (type === "final-spec.completed") {
    const blocking = payload.standards.blocking + payload.spec.blocking;
    const required = blocking > 0 ? "final-blocked" : payload.decisions.length > 0 ? "final-decision" : "owner-review";
    need(handler === required, `final review evidence requires the ${required} handler`);
  }
}

export function resolveWorkflow(config, stage, sender, message) {
  const source = has(config.stages, stage) && config.stages[stage];
  need(source, `unknown workflow stage: ${stage}`);
  need(source.role === sender, `${stage} requires sender ${source.role}`);
  const rule = config.transitions.find(({ from, event }) => from === stage && event === message.type);
  need(rule, `no workflow transition for ${stage} + ${message.type}`);

  const matches = rule.branches.filter(({ when }) => when && when.every((condition) => matchesCondition(condition, message)));
  need(matches.length <= 1, `ambiguous branches for ${stage} + ${message.type}`);
  const selected = matches[0] ?? rule.branches.find(({ when }) => !when);
  need(selected, `no matching branch for ${stage} + ${message.type}`);
  const { role, handler } = config.stages[selected.to];
  enforceDecisionGate(message, handler);
  return { from: stage, event: message.type, stage: selected.to, role, handler };
}
