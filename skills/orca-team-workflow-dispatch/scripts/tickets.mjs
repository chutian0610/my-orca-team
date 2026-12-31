#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const protocolVersion = 5;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const tokenPattern = /^\d{2}-(?:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const statuses = new Set(["ready-for-agent", "in-progress", "done", "blocked"]);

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

function readHeadFile(repo, path) {
  return git(repo, ["show", `HEAD:${path}`]);
}

function requireCommitted(repo, path) {
  try {
    git(repo, ["cat-file", "-e", `HEAD:${path}`]);
  } catch {
    throw new Error(`${path} is not tracked at HEAD; run the implementation-workbench commit gate first`);
  }
  const status = git(repo, ["status", "--porcelain=v1", "--untracked-files=all", "--", path]);
  if (status.trim() !== "") {
    throw new Error(`${path} has working-tree drift; run the implementation-workbench commit gate first`);
  }
}

function readLocalSetup(repo) {
  const path = ".orca/docs/orca-setup.json";
  let value;
  try {
    value = JSON.parse(readHeadFile(repo, path));
  } catch (error) {
    throw new Error(`${path} is missing or malformed at HEAD: ${error.message}`, { cause: error });
  }
  if (value?.status !== "complete" || value?.handoffProtocolVersion !== protocolVersion) {
    throw new Error(`${path} is incomplete or requires handoff protocol ${protocolVersion}`);
  }
  if (value?.issueTracker !== "local") {
    throw new Error(`tickets.mjs currently requires the local tracker; configured mode is ${value?.issueTracker}`);
  }
  return value;
}

function field(lines, label, ticket) {
  const matches = lines.filter((line) => line.startsWith(`${label}:`));
  if (matches.length !== 1) {
    throw new Error(`${ticket} must contain exactly one ${label}: line`);
  }
  return matches[0].slice(label.length + 1).trim();
}

function parseTicket(path, content) {
  const id = path.split("/").at(-1)?.replace(/\.md$/, "");
  if (!id || !tokenPattern.test(id)) throw new Error(`invalid ticket file token: ${path}`);
  const lineEnding = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(lineEnding).map((line) => line.trim()).filter(Boolean);
  const status = field(lines, "Status", id).replaceAll("Status: ", "");
  if (!statuses.has(status)) throw new Error(`${id} has invalid status ${status}`);

  const blockedRaw = field(lines, "Blocked by", id);
  const blockedBy = blockedRaw === "None" ? [] : blockedRaw
    .split(",")
    .map((dependency) => dependency.trim())
    .filter(Boolean);
  if (blockedRaw !== "None" && blockedBy.length === 0) {
    throw new Error(`${id} Blocked by must be None or comma-separated ticket tokens`);
  }
  if (blockedBy.some((dependency) => !tokenPattern.test(dependency))) {
    throw new Error(`${id} has a non-token dependency in Blocked by: ${blockedRaw}`);
  }

  const reworkRaw = field(lines, "Rework attempts", id);
  const reworkAttempts = Number(reworkRaw);
  if (!Number.isInteger(reworkAttempts) || reworkAttempts < 0 || reworkAttempts > 3) {
    throw new Error(`${id} has invalid Rework attempts: ${reworkRaw}`);
  }

  return { id, path, status, reworkAttempts, blockedBy };
}

function inspectTickets(repository, slug, command) {
  if (!slugPattern.test(slug)) throw new Error("--slug must be a kebab-case slug");
  const repo = realpathSync(repository);
  const setup = readLocalSetup(repo);
  const directory = `.orca/${slug}/issues`;
  requireCommitted(repo, ".orca/docs/orca-setup.json");
  requireCommitted(repo, directory);

  let paths;
  try {
    paths = git(repo, ["ls-tree", "-r", "--name-only", "HEAD", "--", directory])
      .split(/\r?\n/)
      .filter(Boolean);
  } catch (error) {
    throw new Error(`unable to list ${directory} at HEAD: ${error.message}`, { cause: error });
  }
  if (paths.length === 0) throw new Error(`${directory} contains no tickets at HEAD`);
  if (paths.some((path) => !path.endsWith(".md"))) {
    throw new Error(`${directory} must contain only Markdown ticket files`);
  }

  const tickets = paths.sort().map((path) => parseTicket(path, readHeadFile(repo, path)));
  const numbers = tickets.map(({ id }) => id.slice(0, 2));
  if (new Set(numbers).size !== numbers.length) {
    throw new Error(`${directory} has duplicate ticket numbers`);
  }
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  for (const ticket of tickets) {
    if (new Set(ticket.blockedBy).size !== ticket.blockedBy.length) {
      throw new Error(`${ticket.id} has duplicate dependencies`);
    }
    if (ticket.blockedBy.includes(ticket.id)) throw new Error(`${ticket.id} blocks itself`);
    for (const dependency of ticket.blockedBy) {
      if (!byId.has(dependency)) throw new Error(`${ticket.id} depends on missing ticket ${dependency}`);
    }
  }

  const visiting = new Set();
  const visited = new Set();
  const visit = (id, chain) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error(`ticket graph has a dependency cycle: ${[...chain, id].join(" -> ")}`);
    visiting.add(id);
    for (const dependency of byId.get(id).blockedBy) visit(dependency, [...chain, id]);
    visiting.delete(id);
    visited.add(id);
  };
  for (const ticket of tickets) visit(ticket.id, []);

  const order = (id) => [Number(id.match(/^(\d{2})-/)?.[1] ?? 999), id];
  tickets.sort((left, right) => order(left.id)[0] - order(right.id)[0] || order(left.id)[1].localeCompare(order(right.id)[1]));
  const active = tickets.filter(({ status }) => status === "in-progress");
  const ready = tickets.filter(({ status, blockedBy }) =>
    status === "ready-for-agent" && blockedBy.every((dependency) => byId.get(dependency).status === "done"));
  const allDone = tickets.every(({ status }) => status === "done");
  const blocked = tickets.filter(({ status }) => status === "blocked");

  let action;
  let selectedTicket;
  if (active.length > 1) throw new Error(`serial discipline violated: ${active.length} tickets are in-progress`);
  if (active.length === 1) {
    action = "wait-active";
    selectedTicket = active[0].id;
  } else if (ready.length > 0) {
    action = command === "select" ? "assign" : "ready";
    selectedTicket = [...ready].sort((left, right) => order(left.id)[0] - order(right.id)[0] || order(left.id)[1].localeCompare(order(right.id)[1]))[0].id;
  } else if (allDone) {
    action = "final-review";
  } else if (blocked.length > 0) {
    action = "blocked";
  } else {
    action = "wait-dependencies";
  }

  const canonical = JSON.stringify(tickets.map(({ id, status, reworkAttempts, blockedBy }) => ({
    id, status, reworkAttempts, blockedBy,
  })));
  return {
    ok: true,
    command,
    mode: "local",
    tracker: setup.issueTracker,
    slug,
    tickets,
    activeTickets: active.map(({ id }) => id),
    readyTickets: ready.map(({ id }) => id),
    blockedTickets: blocked.map(({ id }) => id),
    selectedTicket: selectedTicket ?? null,
    action,
    graphHash: createHash("sha256").update(canonical).digest("hex"),
  };
}

function main([command, ...args]) {
  if (command !== "inspect" && command !== "select") {
    throw new Error("usage: tickets.mjs inspect|select --repo REPO --slug SLUG");
  }
  const options = parseArguments(args, [
    { name: "--repo", required: true },
    { name: "--slug", required: true },
  ]);
  return inspectTickets(options["--repo"], options["--slug"], command);
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
