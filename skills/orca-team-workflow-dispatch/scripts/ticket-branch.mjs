import { execFileSync } from "node:child_process";

export const tokenPattern = /^\d{2}-(?:[a-z0-9]+(?:-[a-z0-9]+)*)$/;

export function ticketBranches(slug, ticket) {
  return [`ticket/${ticket.slice(0, 2)}-${slug}`, `ticket/${ticket}-${slug}`];
}

export function localTicketBranches(repo, branches) {
  const refs = branches.map((branch) => `refs/heads/${branch}`);
  const output = execFileSync("git", ["-C", repo, "for-each-ref", "--format=%(refname)", ...refs], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  const present = new Set(output.trimEnd().split("\n"));
  return branches.filter((branch) => present.has(`refs/heads/${branch}`));
}
