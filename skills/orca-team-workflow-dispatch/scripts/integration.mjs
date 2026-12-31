#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const tokenPattern = /^\d{2}-(?:[a-z0-9]+(?:-[a-z0-9]+)*)$/;

function git(repo, args, { allowedCodes = [0], captureError = false } = {}) {
  try {
    return {
      ok: true,
      code: 0,
      stdout: execFileSync("git", ["-C", repo, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trimEnd(),
    };
  } catch (error) {
    const code = error.status ?? 1;
    if (allowedCodes.includes(code)) {
      return { ok: true, code, stdout: error.stdout?.trimEnd() ?? "", stderr: error.stderr?.trim() ?? error.message };
    }
    throw new Error(captureError && error.stderr ? error.stderr.trim() : `git ${args.join(" ")} failed: ${error.message}`);
  }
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
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout;
  const lock = join(common, `orca-dispatch-${slug}.lock`);
  if (!statSync(lock, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("hold the repository and slug dispatch lock before merging a ticket");
  }
}

function verifySetup(repo) {
  try {
    const gate = JSON.parse(git(repo, ["show", "HEAD:.orca/docs/orca-setup.json"]).stdout);
    if (gate?.status !== "complete" || gate?.handoffProtocolVersion !== 5 || gate?.issueTracker !== "local") {
      throw new Error("setup gate is not a complete local tracker gate");
    }
  } catch (error) {
    throw new Error(`unable to validate setup gate at HEAD: ${error.message}`, { cause: error });
  }
}

function mergeTicket(args) {
  const options = parseArguments(args, [
    { name: "--repo", required: true },
    { name: "--slug", required: true },
    { name: "--ticket", required: true },
    { name: "--base", required: true },
    { name: "--head", required: true },
  ]);
  const { "--repo": repository, "--slug": slug, "--ticket": ticket } = options;
  const base = options["--base"].toLowerCase();
  const head = options["--head"].toLowerCase();
  if (!slugPattern.test(slug)) throw new Error("--slug must be a kebab-case slug");
  if (!tokenPattern.test(ticket)) throw new Error("--ticket must be an NN-ticket-token");
  if (!shaPattern.test(base) || !shaPattern.test(head)) throw new Error("--base and --head must be full commit SHAs");
  const ticketRef = `ticket/${ticket}-${slug}`;

  const repo = realpathSync(resolve(repository));
  requireLock(repo, slug);
  verifySetup(repo);
  const integrationRef = `refs/heads/integrations/${slug}`;
  const checks = [];
  const bind = (label, ref, expected) => {
    const actual = git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).stdout;
    if (actual !== expected) throw new Error(`${label} does not point at ${expected}`);
    checks.push({ label, ref, commit: actual });
  };
  bind("integration", integrationRef, base);
  const currentBranch = git(repo, ["symbolic-ref", "--quiet", "HEAD"], { allowedCodes: [0, 1] }).stdout;
  if (currentBranch !== integrationRef) {
    throw new Error("ticket merge requires the integration branch checkout");
  }
  checks.push({ label: "integration-checkout", ref: integrationRef });
  bind("ticket", ticketRef, head);
  bind("HEAD", "HEAD", base);
  if (git(repo, ["status", "--porcelain=v1", "--untracked-files=all"]).stdout.trim() !== "") {
    throw new Error("integration worktree is not clean");
  }
  checks.push({ label: "clean-worktree", ok: true });
  git(repo, ["merge-base", "--is-ancestor", base, head]);
  const diff = git(repo, ["diff", "--quiet", `${base}...${head}`], { allowedCodes: [0, 1] });
  if (diff.code === 0) throw new Error("the reviewed ticket commit pair has an empty diff");
  checks.push({ label: "reviewed-diff", base, head, ok: true });

  const ticketPath = `.orca/${slug}/issues/${ticket}.md`;
  const ticketContent = git(repo, ["show", `HEAD:${ticketPath}`]).stdout;
  const status = ticketContent.split(/\r?\n/).filter((line) => line.startsWith("Status:"));
  if (status.length !== 1 || status[0] !== "Status: in-progress") {
    throw new Error(`ticket ${ticket} is not in-progress at the integration base`);
  }
  checks.push({ label: "ticket-status", ticket: ticketPath, status: "in-progress" });

  const parent = git(repo, ["rev-parse", "HEAD"]).stdout;
  const message = `Merge ticket ${ticket} into integrations/${slug}`;
  git(repo, ["merge", "--no-ff", "-m", message, head]);
  const mergeCommit = git(repo, ["rev-parse", "HEAD"]).stdout;
  const parents = git(repo, ["rev-list", "--parents", "-n", "1", mergeCommit]).stdout.split(/\s+/);
  if (parents.length !== 3 || parents[1] !== parent || parents[2] !== head) {
    throw new Error("merge commit does not have the expected integration and ticket parents");
  }
  checks.push({ label: "no-ff-merge", mergeCommit, secondParent: head });
  return {
    ok: true,
    action: "merged",
    branch: integrationRef,
    slug,
    ticket,
    ticketRef,
    base,
    head,
    mergeCommit,
    checks,
  };
}

function main([command, ...args]) {
  if (command !== "merge-ticket") {
    throw new Error("usage: integration.mjs merge-ticket --repo REPO --slug SLUG --ticket TICKET --base SHA --head SHA");
  }
  return mergeTicket(args);
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
