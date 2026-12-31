#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const protocolVersion = 5;
const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const tokenPattern = /^\d{2}-(?:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const allowedTransitions = new Map([
  ["ready-for-agent", ["in-progress"]],
  ["in-progress", ["done", "blocked"]],
  ["done", ["in-progress"]],
  ["blocked", ["in-progress"]],
]);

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

function git(repo, args, { allowedCodes = [0] } = {}) {
  try {
    return {
      ok: true,
      code: 0,
      stdout: execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
    };
  } catch (error) {
    const code = error.status ?? 1;
    return {
      ok: allowedCodes.includes(code),
      code,
      stdout: error.stdout ?? "",
      stderr: error.stderr?.trim() ?? error.message,
    };
  }
}

function readLocalSetup(repo) {
  const path = ".orca/docs/orca-setup.json";
  const committed = git(repo, ["show", `HEAD:${path}`]);
  if (!committed.ok) throw new Error(`${path} is missing or unreadable at HEAD: ${committed.stderr}`);
  let value;
  try {
    value = JSON.parse(committed.stdout);
  } catch (error) {
    throw new Error(`${path} is malformed at HEAD: ${error.message}`, { cause: error });
  }
  if (value?.status !== "complete" || value?.handoffProtocolVersion !== protocolVersion) {
    throw new Error(`${path} is incomplete or requires handoff protocol ${protocolVersion}`);
  }
  if (value?.issueTracker !== "local") {
    throw new Error(`ticket-state currently requires the local tracker; configured mode is ${value?.issueTracker}`);
  }
  return value;
}

function readTicket(content, label) {
  const lineEnding = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(lineEnding);
  const statusIndexes = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.startsWith("Status:"));
  if (statusIndexes.length !== 1) throw new Error(`${label} must contain exactly one Status line`);
  const status = statusIndexes[0].line.trim();
  if (!/^Status: (ready-for-agent|in-progress|done|blocked)$/.test(status)) {
    throw new Error(`${label} has an invalid ticket status: ${status}`);
  }
  return { lineEnding, lines, statusIndex: statusIndexes[0].index, status };
}

function withStatus(content, status) {
  const ticket = readTicket(content, "HEAD");
  const lines = [...ticket.lines];
  lines[ticket.statusIndex] = `Status: ${status}`;
  return lines.join(ticket.lineEnding);
}

export function commitChangesOnlyTicketStatus(repo, commit, path, from, to) {
  const parents = git(repo, ["rev-list", "--parents", "-n", "1", commit]).stdout.trim().split(/\s+/);
  if (parents.length !== 2) return false;
  const parent = parents[1];
  const files = git(repo, ["diff", "--name-only", "-z", parent, commit]);
  if (!files.ok) throw new Error(`unable to inspect the previous status commit: ${files.stderr}`);
  if (files.stdout !== `${path}\0`) return false;
  const metadata = git(repo, ["diff", "--summary", parent, commit, "--", path]);
  if (!metadata.ok || metadata.stdout !== "") return false;

  const previous = git(repo, ["show", `${parent}:${path}`]);
  const current = git(repo, ["show", `${commit}:${path}`]);
  if (!previous.ok || !current.ok) {
    throw new Error(`unable to read the previous status commit: ${previous.stderr || current.stderr}`);
  }
  return readTicket(previous.stdout, "parent").status === `Status: ${from}` &&
    current.stdout === withStatus(previous.stdout, to);
}

function validateTicketKey(slug, ticket) {
  if (!slugPattern.test(slug) || !tokenPattern.test(ticket)) {
    throw new Error("--slug must be a kebab-case token and --ticket must be an NN-ticket-token");
  }
}

function validateApproval(ownerApproval) {
  if (!ownerApproval || ownerApproval.length > 200 || /[\x00-\x1f\x7f]/.test(ownerApproval)) {
    throw new Error("--owner-approval must be a one-line owner approval reference of at most 200 characters");
  }
}

function statusMessage(ticket, to, reviewedHead, ownerApproval) {
  return `chore(orca): ticket ${ticket} ${to}` +
    (reviewedHead === undefined ? "" : ` (merged ${reviewedHead.slice(0, 12)})`) +
    (ownerApproval === undefined ? "" : ` (owner-approved ${ownerApproval})`);
}

function requireNoOtherActiveTicket(repo, slug, path) {
  const tickets = git(repo, ["ls-tree", "-rz", "--name-only", "HEAD", "--", `.orca/${slug}/issues/`]);
  if (!tickets.ok) throw new Error(`unable to inspect the ticket graph: ${tickets.stderr}`);
  for (const other of tickets.stdout.split("\0").filter((name) => name !== path && name.endsWith(".md"))) {
    const content = git(repo, ["show", `HEAD:${other}`]);
    if (!content.ok) throw new Error(`unable to read ${other}: ${content.stderr}`);
    if (readTicket(content.stdout, other).status === "Status: in-progress") {
      throw new Error(`another ticket is already in-progress: ${other}`);
    }
  }
}

function validateIntegrationHead(repo, slug, reviewedHead) {
  const branch = git(repo, ["branch", "--show-current"]);
  if (!branch.ok) throw new Error(`unable to identify the current branch: ${branch.stderr}`);
  const expectedBranch = `integrations/${slug}`;
  if (branch.stdout.trim() !== expectedBranch) {
    throw new Error(`ticket bookkeeping requires ${expectedBranch}; current branch is ${branch.stdout.trim() || "detached HEAD"}`);
  }

  if (reviewedHead === undefined) return;
  if (!shaPattern.test(reviewedHead)) throw new Error("--reviewed-head must be a full commit SHA");
  const head = git(repo, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).stdout.trim();
  const headParents = git(repo, ["rev-list", "--parents", "-n", "1", "HEAD"]).stdout.trim().split(/\s+/);
  const parent = git(repo, ["rev-parse", "--verify", "--quiet", "HEAD^^{commit}"]).stdout.trim();
  const parentParents = git(repo, ["rev-list", "--parents", "-n", "1", "HEAD^"]).stdout.trim().split(/\s+/);
  const headIsMerge = head !== "" && headParents.length === 3 && headParents[2] === reviewedHead;
  const parentIsMerge = parent !== "" && parentParents.length === 3 && parentParents[2] === reviewedHead;
  if (!headIsMerge && !parentIsMerge) {
    throw new Error("done bookkeeping must run immediately after the reviewed merge or be retried after its status commit");
  }
}

function commitStatus(args) {
  const options = parseArguments(args, [
    { name: "--repo", required: true },
    { name: "--slug", required: true },
    { name: "--ticket", required: true },
    { name: "--from", required: true },
    { name: "--to", required: true },
    { name: "--reviewed-head" },
    { name: "--owner-approval" },
  ]);
  const repo = resolve(options["--repo"]);
  const slug = options["--slug"];
  const ticket = options["--ticket"];
  const from = options["--from"];
  const to = options["--to"];
  const reviewedHead = options["--reviewed-head"];
  const ownerApproval = options["--owner-approval"]?.trim();
  validateTicketKey(slug, ticket);
  if (!allowedTransitions.get(from)?.includes(to)) {
    throw new Error(`unsupported ticket status transition: ${from} -> ${to}`);
  }
  if ((from === "in-progress" && to === "done") !== (reviewedHead !== undefined)) {
    throw new Error("--reviewed-head is required only for in-progress -> done");
  }
  if ((["blocked", "done"].includes(from) && to === "in-progress") !== (ownerApproval !== undefined)) {
    throw new Error("--owner-approval is required only for blocked or done -> in-progress");
  }
  if (ownerApproval !== undefined) validateApproval(ownerApproval);

  readLocalSetup(repo);
  const path = `.orca/${slug}/issues/${ticket}.md`;
  if (isAbsolute(path) || path.includes("..")) throw new Error("ticket path escaped the repository");
  validateIntegrationHead(repo, slug, reviewedHead);
  if (to === "in-progress") requireNoOtherActiveTicket(repo, slug, path);
  if (!git(repo, ["cat-file", "-e", `HEAD:${path}`]).ok) {
    throw new Error(`${path} is not tracked at HEAD`);
  }

  const head = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  const headRead = git(repo, ["show", `HEAD:${path}`]);
  if (!headRead.ok) throw new Error(`unable to read ${path} at HEAD: ${headRead.stderr}`);
  const headContent = headRead.stdout;
  const headStatus = readTicket(headContent, "HEAD").status;
  if (headStatus !== `Status: ${from}` && headStatus !== `Status: ${to}`) {
    throw new Error(`HEAD ticket status is ${headStatus.slice("Status: ".length)}, expected ${from}`);
  }

  const absolutePath = resolve(repo, path);
  if (!lstatSync(absolutePath, { throwIfNoEntry: false })?.isFile() || realpathSync(absolutePath) !== resolve(realpathSync(repo), path)) {
    throw new Error(`${path} must be a regular file in the working tree`);
  }
  const workingContent = readFileSync(absolutePath, "utf8");
  const workingStatus = readTicket(workingContent, "working tree").status;
  if (workingStatus !== `Status: ${from}` && workingStatus !== `Status: ${to}`) {
    throw new Error(`working-tree ticket status is ${workingStatus.slice("Status: ".length)}; expected ${from} before the transition or ${to} on retry`);
  }

  const desiredContent = withStatus(headContent, to);
  const index = git(repo, ["show", `:${path}`]);
  if (!index.ok || (index.stdout !== headContent && index.stdout !== desiredContent)) {
    throw new Error(`${path} has unexpected index content`);
  }
  for (const comparison of [["HEAD"], ["--cached", "HEAD"]]) {
    const metadata = git(repo, ["diff", "--summary", ...comparison, "--", path]);
    if (!metadata.ok || metadata.stdout !== "") throw new Error(`${path} has unexpected file mode or type changes`);
  }
  const message = statusMessage(ticket, to, reviewedHead, ownerApproval);
  if (headStatus === `Status: ${to}`) {
    if (workingContent !== desiredContent) throw new Error(`${path} has drift unrelated to this ticket transition`);
    const recovered = commitChangesOnlyTicketStatus(repo, head, path, from, to);
    if (!recovered) throw new Error(`HEAD already has ${to} but is not a recognizable ticket bookkeeping commit`);
    if (git(repo, ["show", "-s", "--format=%s", head]).stdout.trimEnd() !== message) {
      throw new Error("ticket bookkeeping retry differs from the committed transition or owner approval");
    }
    return {
      ok: true,
      action: "already-committed",
      branch: `integrations/${slug}`,
      ticket: path,
      from,
      to,
      commit: head,
      ...(reviewedHead === undefined ? {} : { reviewedHead }),
      ...(ownerApproval === undefined ? {} : { ownerApproval }),
    };
  }

  if (workingContent !== headContent && workingContent !== desiredContent) {
    throw new Error(`${path} has drift unrelated to this ticket transition`);
  }
  if (ownerApproval !== undefined) {
    const prior = git(repo, ["log", "--format=%s", "--fixed-strings", `--grep=${message}`, "HEAD", "--", path]);
    if (!prior.ok) throw new Error(`unable to verify prior ticket reopening approvals: ${prior.stderr}`);
    if (prior.stdout.split(/\r?\n/).includes(message)) throw new Error("owner approval was already used to reopen this ticket");
  }
  writeFileSync(absolutePath, desiredContent, { mode: 0o644 });
  const whitespace = git(repo, ["diff", "--check", "HEAD", "--", path]);
  if (!whitespace.ok) throw new Error(`ticket bookkeeping has whitespace errors: ${whitespace.stdout || whitespace.stderr}`);
  const commit = git(repo, ["commit", "-m", message, "--", path]);
  if (!commit.ok) throw new Error(`unable to commit ${path}: ${commit.stderr}`);

  const newHead = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  const clean = git(repo, ["diff", "--quiet", "--", path], { allowedCodes: [0, 1] });
  if (newHead === head || clean.code !== 0) {
    throw new Error(`ticket bookkeeping did not produce a clean commit for ${path}`);
  }
  return {
    ok: true,
    action: "committed",
    branch: `integrations/${slug}`,
    ticket: path,
    from,
    to,
    commit: newHead,
    parent: head,
    ...(reviewedHead === undefined ? {} : { reviewedHead }),
    ...(ownerApproval === undefined ? {} : { ownerApproval }),
  };
}

function verifyReopen(args) {
  const { "--repo": repo, "--slug": slug, "--ticket": ticket, "--commit": commit, "--owner-approval": ownerApproval } = parseArguments(args, [
    { name: "--repo", required: true },
    { name: "--slug", required: true },
    { name: "--ticket", required: true },
    { name: "--commit", required: true },
    { name: "--owner-approval", required: true },
  ]);
  validateTicketKey(slug, ticket);
  validateApproval(ownerApproval);
  if (!shaPattern.test(commit)) throw new Error("--commit must be a full commit SHA");
  readLocalSetup(repo);
  const path = `.orca/${slug}/issues/${ticket}.md`;
  const ref = `refs/heads/integrations/${slug}`;
  if (git(repo, ["rev-parse", "--verify", `${ref}^{commit}`]).stdout.trim() !== commit ||
      git(repo, ["show", "-s", "--format=%s", commit]).stdout.trimEnd() !== statusMessage(ticket, "in-progress", undefined, ownerApproval)) {
    throw new Error("reopen commit or owner approval does not match the current integration tip");
  }
  const from = ["blocked", "done"].find((status) => commitChangesOnlyTicketStatus(repo, commit, path, status, "in-progress"));
  if (!from) throw new Error("reopen commit must change only the specified ticket from blocked or done to in-progress");
  return { ok: true, ticket: path, from, commit, ownerApproval };
}

function main(args) {
  const [command, ...rest] = args;
  if (command === "commit-status") return commitStatus(rest);
  if (command === "verify-reopen") return verifyReopen(rest);
  throw new Error("usage: ticket-state.mjs commit-status --repo REPO --slug SLUG --ticket TICKET --from STATUS --to STATUS [--reviewed-head SHA] [--owner-approval REF] | verify-reopen --repo REPO --slug SLUG --ticket TICKET --commit SHA --owner-approval REF");
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
