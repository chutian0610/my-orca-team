import { basename } from "node:path";
import { readSkill, skillFolders } from "./skill-frontmatter.mjs";

const folders = skillFolders();
for (const folder of folders) {
  try {
    readSkill(folder);
  } catch (error) {
    console.error(`skills/${basename(folder)}/SKILL.md: ${error.message}`);
    process.exitCode = 1;
  }
}

if (!process.exitCode) console.log(`Agent Skills frontmatter verified for ${folders.length} Orca Team skills.`);
