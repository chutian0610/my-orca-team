import { readFileSync, readdirSync } from "node:fs";
import { isAbsolute } from "node:path";

const directory = new URL("../references/events/", import.meta.url);
export const protocolVersion = 5;
const envelopes = [
  "protocolVersion", "type", "eventId", "correlationId", "repo", "slug", "originRoom", "ack", "tracker", "payload",
];
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const token = /^[a-z0-9][a-z0-9._-]*$/;
const eventName = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$/;
const severity = ["blocking", "decision-required", "non-blocking"];

const record = (value) => value && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value.trim() !== "";
const matches = (value, regex) => typeof value === "string" && regex.test(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const issue = (value) => count(value) && value > 0;
const oneLine = (value) => text(value) && !/[\x00-\x1f\x7f]/.test(value);
const absolute = (value) => oneLine(value) && isAbsolute(value);
const artifact = (value) => oneLine(value) && !/[\\:]/.test(value) &&
  value.split("/").every((part) => part && part !== "." && part !== "..");
const keysMatch = (value, keys) => record(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

function need(condition, message) {
  if (!condition) throw new Error(message);
}

const kinds = {
  artifact,
  artifacts: (value) => Array.isArray(value) && value.every(artifact),
  finalReport: (value) => artifact(value) || (absolute(value) && artifact(value.slice(1)) &&
    /\/orca-final-reports\/[a-z0-9-]+\/[A-Za-z0-9._%-]+\.md$/.test(value)),
  boolean: (value) => typeof value === "boolean",
  line: oneLine,
  text,
  texts: (value) => Array.isArray(value) && value.length > 0 && value.every(text),
  slug: (value) => matches(value, slug),
  id: (value) => matches(value, /^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  sha: (value) => matches(value, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  ref: (value) => matches(value, /^refs\/(?:heads|remotes)\/[A-Za-z0-9][A-Za-z0-9/._-]*$/) &&
    !value.includes("..") && value.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".lock")) &&
    !value.endsWith("."),
  ticket: (value) => artifact(value),
  tickets: (value) => Array.isArray(value) && value.length > 0 && value.every((ticket) => kinds.ticket(ticket)),
  findings: (value) => keysMatch(value, severity) && severity.every((key) => count(value[key])),
  decisions: (value) => Array.isArray(value) && value.every((entry) =>
    keysMatch(entry, ["question", "tickets"]) && text(entry.question) &&
    Array.isArray(entry.tickets) && entry.tickets.every((ticket) => kinds.ticket(ticket))),
  worktree: (value) => keysMatch(value, ["id", "path", "branch"]) &&
    oneLine(value.id) && absolute(value.path) && kinds.ref(value.branch),
  rework: (value) => count(value) && value <= 3,
  retryRework: (value) => Number.isSafeInteger(value) && value >= 1 && value <= 3,
  exhaustedRework: (value) => value === 3,
  firstReturn: (value) => value === 1,
  returnCount: (value) => count(value) && value < 2,
  reviewSource: (value) => value === "ticket-review" || value === "owner-review",
};

export function loadCatalog() {
  const catalog = new Map();
  for (const file of readdirSync(directory).sort()) {
    if (!file.endsWith(".json")) continue;
    const def = JSON.parse(readFileSync(new URL(file, directory), "utf8"));
    need(matches(def.type, eventName) && file === `${def.type}.json` && !catalog.has(def.type),
      `non-unique type or invalid reference filename: ${file}`);
    need(text(def.summary) && Object.keys(def).every((key) =>
      ["type", "summary", "required", "optional", "localRequired"].includes(key)),
    `invalid event definition or summary: ${def.type}`);
    need(record(def.required), `missing payload definition: ${def.type}`);
    const fields = new Set();
    for (const section of [def.required, def.optional ?? {}, def.localRequired ?? {}]) {
      need(record(section), `invalid payload section: ${def.type}`);
      for (const [name, kind] of Object.entries(section)) {
        need(!fields.has(name) && Object.hasOwn(kinds, kind), `duplicate field or unknown kind: ${def.type}.${name}`);
        fields.add(name);
      }
    }
    catalog.set(def.type, def);
  }
  need(catalog.size > 0, "missing event references");
  return catalog;
}

function trackerMode(tracker) {
  if (tracker?.mode === "local") {
    need(keysMatch(tracker, ["mode", "intake"]) && artifact(tracker.intake), "invalid local tracker");
    return "local";
  }
  need(false, "invalid local tracker");
}

export function validateMessage(message, catalog = loadCatalog()) {
  need(keysMatch(message, envelopes), `message requires exactly: ${envelopes.join(", ")}`);
  need(message.protocolVersion === protocolVersion, "unsupported protocol version");
  need(message.ack === "no-ack", "cross-role handoffs require no-ack");
  const def = catalog.get(message.type);
  need(def, "unknown message type");
  need(matches(message.eventId, token) && matches(message.correlationId, token) && matches(message.slug, slug) &&
    absolute(message.repo) && oneLine(message.originRoom), "invalid eventId, correlationId, slug, repo or originRoom");
  const mode = trackerMode(message.tracker);
  const required = { ...def.required, ...def.localRequired };
  const optional = { ...def.optional };
  const allowed = { ...required, ...optional };
  const payload = message.payload;
  need(record(payload), "payload must be an object");
  for (const key of Object.keys(required)) need(Object.hasOwn(payload, key), `missing payload.${key}`);
  for (const [key, value] of Object.entries(payload)) {
    need(Object.hasOwn(allowed, key), `unexpected payload.${key}`);
    need(kinds[allowed[key]](value, mode), `invalid payload.${key}: expected ${allowed[key]}`);
  }
  if (Object.hasOwn(payload, "returnAttempts")) {
    need((payload.returnAttempts > 0) === Object.hasOwn(payload, "returnLedger"),
      "provide returnLedger exactly when a research return has occurred");
  }
  if (message.type === "research.completed" && payload.needsOwnerDecision) {
    need(Object.hasOwn(payload, "decisionReason"), "missing payload.decisionReason");
  }
  if (message.type === "ticket.owner-rework-requested") {
    need(Object.hasOwn(payload, "reopenCommit") === Object.hasOwn(payload, "approvalRef"),
      "provide reopenCommit together with approvalRef");
  }
  if (message.type === "ticket.rework-requested" && Object.hasOwn(payload, "reopenCommit")) {
    need(payload.source === "owner-review", "reopenCommit requires an owner-review rework");
  }
  if (Object.hasOwn(payload, "decisions")) {
    const blocking = payload.standards.blocking + payload.spec.blocking;
    const decisions = payload.standards["decision-required"] + payload.spec["decision-required"];
    need(payload.decisions.length === decisions, "provide one decision record per decision-required finding");
    need(message.type !== "ticket.review-passed" || blocking === 0, "passing ticket review contains blocking findings");
    if (message.type === "final-spec.completed") {
      need((blocking > 0) === Object.hasOwn(payload, "defects"),
        "final-spec blocking findings require a defect list, otherwise omit it");
    }
  }
  return def;
}
