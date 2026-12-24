import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function scalar(value) {
  return value.trim().replace(/^['"]|['"]$/g, "");
}

const failures = [];
const skillsDir = join(root, "skills");

for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const file = join(skillsDir, entry.name, "SKILL.md");
  const where = relative(root, file);

  if (!entry.name.startsWith("orca-team-")) {
    failures.push(`${where}: directory must start with \`orca-team-\``);
    continue;
  }

  let content;
  try {
    content = readFileSync(file, "utf8");
  } catch {
    failures.push(`${where}: missing SKILL.md`);
    continue;
  }

  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    failures.push(`${where}: no frontmatter block`);
    continue;
  }

  for (const key of ["name", "description"]) {
    const value = match[1].match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
    if (!value || scalar(value[1]) === "") {
      failures.push(`${where}: missing \`${key}\``);
    }
  }

  const nameValue = match[1].match(/^name:\s*(.+)$/m);
  const name = nameValue ? scalar(nameValue[1]) : "";
  const prefix = "orca-team-";
  const suffix = name.startsWith(prefix) ? name.slice(prefix.length) : "";
  if (!/^[a-z0-9][a-z0-9-]*$/.test(suffix)) {
    failures.push(`${where}: name must be \`orca-team-<kebab-case>\``);
    continue;
  }

  const expectedDirectory = `orca-team-${suffix}`;
  if (entry.name !== expectedDirectory) {
    failures.push(`${where}: directory must be \`${expectedDirectory}\``);
  }
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log("All flat Orca Team skill names are valid.");
