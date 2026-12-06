// review-gate, Claude Code PreToolUse hook for Bash: refuses, with a reminder, when Claude tries to run the owner's
// waiver (waive.mjs) or `git push --no-verify`. Both skip the gate, so they are for the owner to run themselves.
//
// This is a reminder, not a wall. Matching the text of a command is a weak way to enforce anything: a shell can run
// the same thing in many other spellings (a variable, a script file, `sh -c`, ...). The real check is the git
// pre-push hook; this hook only stops the plain, honest attempts and tells Claude to ask the owner instead.
//
// Always exits 0. It prints nothing for other commands (Claude Code's normal permission flow continues) and a deny
// decision as JSON for the two above.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REASON =
  "review gate: the waiver and git push --no-verify are for the owner to run themselves (for example as a ! command); " +
  "ask the owner instead.";

// A leading `NAME=value` before a command sets an environment variable for it; it is not the command itself.
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

// Splits a command line into the simple commands it chains (on &&, ||, ;, | and newlines), each as a list of words.
// Words are split on whitespace, with surrounding single or double quotes removed. This is deliberately simple; it
// is not a shell parser.
function segments(command) {
  return command
    .split(/&&|\|\||;|\||\n/)
    .map((segment) =>
      segment
        .trim()
        .split(/\s+/)
        .filter((word) => word !== "")
        .map((word) => word.replace(/^(["'])(.*)\1$/, "$2")),
    );
}

// True when `word` is the program `name`, typed bare or as a path ending in /name.
const isProgram = (word, name) => word === name || word.endsWith(`/${name}`);

// `node … waive.mjs …`: node runs a file whose name is waive.mjs.
function runsWaiver(words) {
  return isProgram(words[0], "node") && words.slice(1).some((word) => path.basename(word) === "waive.mjs");
}

// `git … push … --no-verify`: the git subcommand is push, and --no-verify is one of its words.
function pushesWithoutVerify(words) {
  if (!isProgram(words[0], "git")) return false;
  // Find the subcommand: the first word that is not an option and not the value of `-C <dir>` or `-c <name=value>`.
  let i = 1;
  while (i < words.length && words[i].startsWith("-")) {
    i += words[i] === "-C" || words[i] === "-c" ? 2 : 1;
  }
  return words[i] === "push" && words.slice(i + 1).includes("--no-verify");
}

// Returns the reason to refuse `command`, or null to let it through. Anything that is not a string is let through:
// this hook only reminds, and the pre-push hook is what refuses a push.
export function shouldDeny(command) {
  if (typeof command !== "string") return null;
  for (const segment of segments(command)) {
    // Skip `NAME=value` words in front of the command.
    let start = 0;
    while (start < segment.length && ASSIGNMENT.test(segment[start])) start++;
    const words = segment.slice(start);
    if (words.length === 0) continue;
    if (runsWaiver(words) || pushesWithoutVerify(words)) return REASON;
  }
  return null;
}

// True when this file was started directly (`node on-bash.mjs`), not imported by a test. Node resolves symlinks
// for import.meta.url but not for process.argv[1], so resolve them here too: the plugin folder may be reached
// through a link. A path that cannot be resolved means not started directly.
function startedDirectly() {
  try {
    return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

// Run as a hook only when started directly, not when a test imports shouldDeny.
if (startedDirectly()) {
  try {
    const input = JSON.parse(fs.readFileSync(0, "utf8"));
    const reason = shouldDeny(input?.tool_input?.command);
    if (reason) {
      const decision = {
        hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
      };
      // Synchronous write, so the output is complete before process.exit.
      fs.writeSync(1, JSON.stringify(decision));
    }
  } catch {
    // Bad input: no decision, so Claude Code's normal permission flow continues.
  }
  process.exit(0);
}
