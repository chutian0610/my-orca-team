#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const statuses = ["prepared", "attempt-unknown", "recorded", "confirmed-undelivered"];
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const tokenPattern = /^[a-z0-9][a-z0-9._:-]*$/;
const stagePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const revisionPattern = /^[a-f0-9]{64}$/;
const recipientPattern = /^bot:[a-z][a-z0-9-]*$/;
const chatPattern = /^[A-Za-z0-9][\w:-]*$/;
const rolePattern = /^[a-z][a-z0-9-]*$/;

function git(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
}

function parseArguments(args, definitions) {
  const values = {};
  for (const definition of definitions) values[definition.name] = definition.default;
  for (let index = 0; index < args.length;) {
    const name = args[index];
    const definition = definitions.find((entry) => entry.name === name);
    if (!definition) throw new Error(`unknown option: ${name}`);
    if (index + 1 >= args.length) throw new Error(`missing value for ${name}`);
    values[name] = args[index + 1];
    index += 2;
  }
  for (const definition of definitions) {
    if (definition.required && values[definition.name] === undefined) {
      throw new Error(`missing required option: ${definition.name}`);
    }
  }
  return values;
}

function requireLock(repo, slug) {
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const lock = join(common, `orca-dispatch-${slug}.lock`);
  if (!statSync(lock, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("hold the repository and slug dispatch lock before accessing delivery state");
  }
  return join(common, "orca-deliveries", `${slug}.json`);
}

function readState(file) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(state) || state.some((record) => !validateRecord(record))) {
      throw new Error("invalid delivery ledger");
    }
    return state;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return [];
  }
}

function validateRecord(record) {
  return record && [
    record.eventId, record.stage, record.workflowRevision, record.recipient,
    record.bodyDigest, record.sender, record.originRoom, record.targetChat,
  ].every((value) => typeof value === "string") &&
    tokenPattern.test(record.eventId) && stagePattern.test(record.stage) &&
    revisionPattern.test(record.workflowRevision) && recipientPattern.test(record.recipient) &&
    rolePattern.test(record.sender) && typeof record.originRoom === "string" && record.originRoom !== "" &&
    chatPattern.test(record.targetChat) &&
    /^[a-f0-9]{64}$/.test(record.bodyDigest) && statuses.includes(record.status) &&
    (record.orcaMessageId === undefined || typeof record.orcaMessageId === "string") &&
    (record.evidence === undefined || typeof record.evidence === "string") &&
    (record.priorReconciliations === undefined || (Array.isArray(record.priorReconciliations) &&
      record.priorReconciliations.every((entry) => typeof entry?.evidence === "string" && typeof entry.reconciledAt === "string")));
}

function publish(file, state) {
  const directory = join(file, "..");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const scratch = mkdtempSync(join(directory, ".delivery-"));
  try {
    const prepared = join(scratch, "state.json");
    writeFileSync(prepared, JSON.stringify(state, null, 2), { mode: 0o600 });
    renameSync(prepared, file);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function binding(record, options) {
  return record.stage === options["--stage"] && record.workflowRevision === options["--workflow-revision"] &&
    record.recipient === options["--recipient"] && record.bodyDigest === options.bodyDigest &&
    record.sender === options["--sender"] && record.originRoom === options["--origin-room"] &&
    record.targetChat === options["--target-chat"];
}

function main([command, repository, slug, ...args]) {
  if (!repository || !slug || !slugPattern.test(slug)) {
    throw new Error("usage: delivery-state.mjs COMMAND REPO SLUG --event-id ID [...]; see the workflow-dispatch skill");
  }
  const repo = resolve(repository);
  const file = requireLock(repo, slug);
  const state = readState(file);
  const find = (eventId) => {
    if (!tokenPattern.test(eventId ?? "")) throw new Error("--event-id is required");
    return state.find((record) => record.eventId === eventId);
  };

  if (command === "inspect") {
    const options = parseArguments(args, [{ name: "--event-id" }]);
    const records = options["--event-id"] === undefined ? state : state.filter(({ eventId }) => eventId === options["--event-id"]);
    return { ok: true, records };
  }

  const options = parseArguments(args, [
    { name: "--event-id", required: true },
    { name: "--stage", required: true },
    { name: "--workflow-revision", required: true },
    { name: "--recipient", required: true },
    { name: "--sender", required: true },
    { name: "--origin-room", required: true },
    { name: "--body-file", required: true },
    { name: "--target-chat", required: true },
    { name: "--orca-message-id" },
    { name: "--evidence" },
  ]);
  if (!stagePattern.test(options["--stage"])) throw new Error("--stage must be a kebab-case workflow stage");
  if (!revisionPattern.test(options["--workflow-revision"])) throw new Error("--workflow-revision must be a SHA-256 revision");
  if (!recipientPattern.test(options["--recipient"])) throw new Error("--recipient must be bot:<role>");
  if (!rolePattern.test(options["--sender"])) throw new Error("--sender must be the sending role");
  if (!options["--origin-room"]) throw new Error("--origin-room is required");
  if (!chatPattern.test(options["--target-chat"])) throw new Error("--target-chat is required");
  const body = readFileSync(resolve(options["--body-file"]), { encoding: "utf8" });
  const bodyDigest = createHash("sha256").update(body).digest("hex");
  const current = find(options["--event-id"]);
  const context = { ...options, bodyDigest };

  if (command === "prepare") {
    if (current) {
      if (!binding(current, context)) throw new Error("delivery event is already bound to a different body or route");
      return { ok: true, action: "existing", record: current };
    }
    const record = {
      eventId: options["--event-id"],
      stage: options["--stage"],
      workflowRevision: options["--workflow-revision"],
      recipient: options["--recipient"],
      sender: options["--sender"],
      originRoom: options["--origin-room"],
      targetChat: options["--target-chat"],
      bodyDigest,
      status: "prepared",
      createdAt: new Date().toISOString(),
    };
    publish(file, [...state, record]);
    return { ok: true, action: "prepared", record };
  }
  if (!current) throw new Error("delivery intent has not been prepared");
  if (!binding(current, context)) throw new Error("prepared body or route differs from the delivery intent");

  if (command === "mark-attempted") {
    if (current.status === "recorded" || current.status === "attempt-unknown") {
      throw new Error(`cannot mark a ${current.status} delivery as attempted`);
    }
    if (current.status === "confirmed-undelivered") {
      current.priorReconciliations ??= [];
      current.priorReconciliations.push({ evidence: current.evidence, reconciledAt: current.reconciledAt });
      delete current.evidence;
      delete current.reconciledAt;
    }
    current.status = "attempt-unknown";
    publish(file, state);
    return { ok: true, action: "marked", record: current };
  }
  if (command === "record-sent") {
    const messageId = options["--orca-message-id"]?.trim();
    if (!messageId) throw new Error("--orca-message-id is required");
    if (current.status === "recorded") {
      if (current.orcaMessageId !== messageId) throw new Error("delivery already has a different Orca message ID");
      return { ok: true, action: "existing", record: current };
    }
    if (current.status === "confirmed-undelivered") throw new Error("a confirmed non-delivery cannot be marked sent");
    if (current.status !== "attempt-unknown") {
      throw new Error("record-sent requires an attempt-unknown delivery; run mark-attempted before the transport");
    }
    current.status = "recorded";
    current.orcaMessageId = messageId;
    current.recordedAt = new Date().toISOString();
    publish(file, state);
    return { ok: true, action: "recorded", record: current };
  }
  if (command === "confirm-not-sent") {
    const evidence = options["--evidence"]?.trim();
    if (!evidence) throw new Error("--evidence must identify the reconciled Orca record");
    if (current.status === "confirmed-undelivered") {
      if (current.evidence !== evidence) throw new Error("non-delivery evidence differs from the recorded reconciliation");
      return { ok: true, action: "existing", record: current };
    }
    if (current.status === "recorded") throw new Error("a recorded delivery cannot become a non-delivery");
    if (current.status !== "attempt-unknown") {
      throw new Error("confirm-not-sent requires an attempt-unknown delivery; run mark-attempted before the transport");
    }
    if (current.priorReconciliations?.some((entry) => entry.evidence === evidence)) {
      throw new Error("non-delivery evidence belongs to an earlier attempt");
    }
    current.status = "confirmed-undelivered";
    current.evidence = evidence;
    current.reconciledAt = new Date().toISOString();
    publish(file, state);
    return { ok: true, action: "confirmed", record: current };
  }
  throw new Error("usage: delivery-state.mjs prepare|mark-attempted|record-sent|confirm-not-sent|inspect REPO SLUG [...]");
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
