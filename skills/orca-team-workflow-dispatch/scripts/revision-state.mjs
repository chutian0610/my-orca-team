import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { workflowPath } from "./workflow.mjs";

const reasons = ["completed", "deferred", "cancelled"];
const token = /^[a-z0-9][a-z0-9._-]*$/;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const revisionHash = /^[a-f0-9]{64}$/;

function git(repo, ...args) {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
}

function readState(file) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(state) || state.some(({ requestId, status }) =>
      typeof requestId !== "string" || !token.test(requestId) || !["open", ...reasons].includes(status))) {
      throw new Error("invalid revision state");
    }
    return state;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return [];
  }
}

function publish(directory, file, record, publishFile = renameSync) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const scratch = mkdtempSync(join(directory, ".revision-"));
  try {
    const prepared = join(scratch, "state.json");
    writeFileSync(prepared, JSON.stringify(record), { mode: 0o600 });
    publishFile(prepared, file);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function readCancellation(file) {
  try {
    const intent = JSON.parse(readFileSync(file, "utf8"));
    if (!intent || ![intent.requestId, intent.itemId, intent.blockerEventId, intent.ownerDecisionRef]
      .every((part) => typeof part === "string" && part.trim())) throw new Error("invalid revision cancellation intent");
    return intent;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

async function waitForLock(lock, timeout) {
  const deadline = performance.now() + timeout;
  do {
    try {
      mkdirSync(lock, { mode: 0o700 });
      return { acquired: true, lock };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const observed = statSync(lock, { throwIfNoEntry: false });
      if (observed && !observed.isDirectory()) throw error;
    }
    await delay(Math.min(100, Math.max(0, deadline - performance.now())));
  } while (performance.now() < deadline);
  return { acquired: false, lock };
}

function verifyBase(repo, slug, record, expected = record.baseSha) {
  if (!revisionHash.test(record.workflowRevision ?? "") || !sha.test(record.baseSha ?? "")) {
    throw new Error("revision request has no bound workflow revision or integration base");
  }
  const revision = createHash("sha256").update(readFileSync(join(repo, workflowPath))).digest("hex");
  if (revision !== record.workflowRevision) throw new Error("workflow configuration drifted from the revision request");
  const ref = `refs/heads/integrations/${slug}`;
  if (git(repo, "rev-parse", "--verify", `${ref}^{commit}`) !== expected) {
    throw new Error("integration tip differs from the revision request");
  }
  return ref;
}

async function main([command, repository, slug, ...args]) {
  const [requestId, arg, baseSha, ownerDecisionRef] = args;
  const length = { inspect: 0, open: 3, check: 1, "check-return": 2, retire: 2, "queue-cancel": 4, "pending-cancel": 1, "wait-lock": 1 };
  if (!Object.hasOwn(length, command) || args.length !== length[command] || !repository ||
    !slug || !slugPattern.test(slug) || (requestId !== undefined && !token.test(requestId)) ||
    (command === "retire" && !reasons.includes(arg)) || (command === "check-return" && !sha.test(arg))) {
    throw new Error("usage: revision-state.mjs COMMAND REPO SLUG [REQUEST_ID ...]; see the workflow-dispatch skill");
  }
  const repo = resolve(repository);
  const common = git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir");
  const lock = join(common, `orca-dispatch-${slug}.lock`);
  if (command === "wait-lock") {
    const timeout = Number(requestId);
    if (!/^\d+$/.test(requestId) || !Number.isInteger(timeout) || timeout < 1 || timeout > 60000) {
      throw new Error("wait-lock requires a timeout between 1 and 60000 milliseconds");
    }
    return waitForLock(lock, timeout);
  }
  const directory = join(common, "orca-revisions");
  const pendingFile = requestId && join(directory, `${slug}.cancel`, `${requestId}.json`);
  if (command === "queue-cancel") {
    const [, itemId, blockerEventId] = args;
    if (![itemId, blockerEventId, ownerDecisionRef].every((part) => part.trim())) {
      throw new Error("cancellation requires an item, blocker event and owner decision reference");
    }
    const intent = { requestId, itemId, blockerEventId, ownerDecisionRef };
    try {
      publish(join(directory, `${slug}.cancel`), pendingFile, intent, linkSync);
      return intent;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const existing = readCancellation(pendingFile);
      if (existing.itemId !== itemId || existing.blockerEventId !== blockerEventId) {
        throw new Error("existing cancellation intent is bound to a different item or blocker");
      }
      return existing;
    }
  }
  if (!statSync(lock, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("hold the repository and slug dispatch lock before accessing revision state");
  }
  if (command === "pending-cancel") return readCancellation(pendingFile);
  const advancesRevision = ["open", "check", "check-return"].includes(command) ||
    (command === "retire" && arg !== "cancelled");
  if (advancesRevision && readCancellation(pendingFile)) {
    throw new Error("revision request has a pending cancellation");
  }
  const file = join(directory, `${slug}.json`);
  const state = readState(file);
  const current = state.at(-1) ?? null;
  if (command === "inspect") return current;
  if (command === "open") {
    const record = { requestId, status: "open", workflowRevision: arg, baseSha };
    if (current?.requestId === requestId && current.status === "open") {
      if (current.workflowRevision !== arg || current.baseSha !== baseSha) throw new Error("cannot change an open revision request binding");
      verifyBase(repo, slug, record);
      return current;
    }
    if (current?.status === "open" || state.some((entry) => entry.requestId === requestId)) {
      throw new Error("revision request is already retired or another request is open");
    }
    verifyBase(repo, slug, record);
    publish(directory, file, [...state, record]);
    return record;
  }
  if (command === "retire" && current?.requestId === requestId && current.status === arg) return current;
  if (command === "retire" && arg === "cancelled" && current?.status !== "open" &&
    !state.some((entry) => entry.requestId === requestId)) {
    const cancelled = { requestId, status: arg };
    publish(directory, file, [...state, cancelled]);
    return cancelled;
  }
  if (current?.requestId !== requestId || current.status !== "open") {
    throw new Error("revision request is not current and open");
  }
  if (command === "check" || command === "check-return") {
    const ref = verifyBase(repo, slug, current, arg);
    if (git(repo, "symbolic-ref", "--quiet", "HEAD") !== ref) {
      throw new Error("revision check requires the integration branch checkout");
    }
    if (command === "check-return") {
      git(repo, "merge-base", "--is-ancestor", current.baseSha, arg);
    }
    return current;
  }
  const retired = { ...current, status: arg };
  publish(directory, file, [...state.slice(0, -1), retired]);
  return retired;
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2))));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
