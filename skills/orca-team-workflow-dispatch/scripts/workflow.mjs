import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const workflowPath = "docs/agents/orca-workflow.json";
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
  implementation: { role: "dev", accepts: ["ticket.assigned", "ticket.rework-requested"], emits: ["ticket.review-requested"] },
  "ticket-review": { role: "qa", accepts: ["ticket.review-requested", "ticket.owner-rework-requested"], emits: ["ticket.rework-requested", "ticket.review-passed", "ticket.circuit-broken"] },
  "ticket-decision": { role: "dispatch", accepts: ["ticket.review-passed"], emits: ["ticket.assigned", "final-spec.requested"] },
  "ticket-blocked": { role: "dispatch", accepts: ["ticket.circuit-broken"], emits: ["ticket.owner-rework-requested"] },
  "final-review": { role: "qa", accepts: ["final-spec.requested"], emits: ["final-spec.completed"] },
  "final-blocked": { role: "dispatch", accepts: ["final-spec.completed"], emits: ["ticket.owner-rework-requested"] },
  "final-decision": { role: "dispatch", accepts: ["final-spec.completed"], emits: ["ticket.owner-rework-requested", "retro.requested"] },
  "owner-review": { role: "dispatch", accepts: ["final-spec.completed"], emits: ["ticket.owner-rework-requested", "retro.requested"] },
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
  const kind = [definition.required, definition.optional, definition.localRequired, definition.localOrOptional]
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
