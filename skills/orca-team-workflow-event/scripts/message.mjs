import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { loadCatalog, validateMessage } from "./protocol.mjs";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));

function main([command, ...args]) {
  if (command === "catalog" && args.length === 0) return [...loadCatalog().values()];
  if (command === "new-id" && args.length === 0) return randomUUID();
  if (command === "validate" && args.length === 1) return validateMessage(read(args[0]));
  throw new Error("usage: message.mjs catalog | new-id | validate FILE");
}

try {
  const output = main(process.argv.slice(2));
  console.log(typeof output === "string" ? output : JSON.stringify(output, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
