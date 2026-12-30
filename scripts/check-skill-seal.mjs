import { readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const skillsRoot = join(root, "skills");

const pairedWorkflowSkills = new Set([
  "orca-team-workflow-event",
  "orca-team-workflow-dispatch",
]);

const forbiddenRepoFiles = [
  "docs/orca/",
  "scripts/check-",
  "scripts/install-orca-bots",
  "package.json",
  "node_modules",
  "bots/",
  "skills/README.md",
  "/Users/",
  "~/.agents",
  "~/.codex",
];

const crossSkillFilePath =
  /(^|[^\w./-])(?:skills\/)?orca-team-[a-z-]+\/(?:SKILL\.md|scripts\/|references\/|assets\/|[\w.-]+\.(?:mjs|json|md|yaml))/;

const markdownLink = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

const failures = [];

for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const skillDir = join(skillsRoot, entry.name);

  for (const path of walk(skillDir)) {
    const displayPath = relative(root, path);
    const lines = readFileSync(path, "utf8").split(/\r?\n/);

    for (const [index, line] of lines.entries()) {
      for (const forbidden of forbiddenRepoFiles) {
        if (line.includes(forbidden)) {
          failures.push(`${displayPath}:${index + 1}: references skill-repository path "${forbidden}"`);
        }
      }

      const crossSkill = line.match(crossSkillFilePath)?.[0]?.trim();
      if (crossSkill && !pairedWorkflowSkills.has(crossSkill.match(/orca-team-[a-z-]+/)[0])) {
        failures.push(`${displayPath}:${index + 1}: references another skill's file "${crossSkill}"`);
      }

      for (const match of line.matchAll(markdownLink)) {
        const target = match[1];
        if (/^[a-z][a-z\d+.-]*:/.test(target) || target.startsWith("#")) continue;
        if (target.startsWith("/") || isAbsolute(target)) {
          failures.push(`${displayPath}:${index + 1}: markdown link leaves the skill: ${target}`);
          continue;
        }
        const resolved = resolve(dirname(path), target);
        if (!resolved.startsWith(skillDir + sep)) {
          failures.push(`${displayPath}:${index + 1}: markdown link leaves the skill: ${target}`);
        }
      }
    }
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exitCode = 1;
}
