// review-gate, Claude Code PreToolUse hook for Bash: refuses, with a reminder, when Claude tries to run the owner's
// waiver (waive.mjs) or `git push --no-verify`. Both skip the gate, so they are for the owner to run themselves.
// The waiver is refused everywhere. `git push --no-verify` is refused only in a project set up with review-gate (its
// pre-push hook is ours), since elsewhere there is no gate to skip.
//
// This is a reminder, not a wall. Matching the text of a command is a weak way to enforce anything: a shell can run
// the same thing in many other spellings (a variable, a script file, `sh -c`, ...). The real check is the git
// pre-push hook; this hook only stops the plain, honest attempts and tells Claude to ask the owner instead.
//
// Always exits 0. It prints nothing for other commands (Claude Code's normal permission flow continues) and a deny
// decision as JSON for the two above.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hookState, hooksDir } from "./hook-file.mjs";
import { git } from "./state.mjs";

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

// Git accepts any unique start of a long option (`--no-verif`, `--no-v`), and a word may carry `=value`. A word counts
// as --no-verify when its name (the part before any `=`) starts --no-verify and is at least as long as `--no-v`, the
// shortest start that rules out other push options such as `--no-thin`.
const NO_VERIFY = "--no-verify";
const SHORTEST = "--no-v".length;
function isNoVerify(word) {
  const name = word.split("=")[0];
  return name.length >= SHORTEST && NO_VERIFY.startsWith(name);
}

// Options git takes before the subcommand whose value is the next word, such as `-C <dir>`. The subcommand search
// skips the value too, so `git --git-dir .git push` finds push and not `.git`.
const TAKES_VALUE = ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"];

// `git … push … --no-verify`: the git subcommand is push, and --no-verify (or a start of it) is one of its words.
// Returns null for anything else, or the list of `-C <dir>` folders given before push (empty when there are none),
// so the caller can tell which repo the push runs in.
function pushesWithoutVerify(words) {
  if (!isProgram(words[0], "git")) return null;
  // Find the subcommand: the first word that is not an option and not the value of an option in TAKES_VALUE.
  const dirs = [];
  let i = 1;
  while (i < words.length && words[i].startsWith("-")) {
    if (words[i] === "-C" && i + 1 < words.length) dirs.push(words[i + 1]);
    i += TAKES_VALUE.includes(words[i]) ? 2 : 1;
  }
  return words[i] === "push" && words.slice(i + 1).some(isNoVerify) ? dirs : null;
}

// Which of the two commands `command` runs: { waiver, pushes }. waiver is true when it runs the waiver; pushes holds
// one list of `-C` folders for each `git push --no-verify` in it (none for anything else). Anything that is not a
// string runs neither: this hook only reminds, and the pre-push hook is what refuses a push.
function matches(command) {
  const found = { waiver: false, pushes: [] };
  if (typeof command !== "string") return found;
  for (const segment of segments(command)) {
    // Skip `NAME=value` words in front of the command.
    let start = 0;
    while (start < segment.length && ASSIGNMENT.test(segment[start])) start++;
    const words = segment.slice(start);
    if (words.length === 0) continue;
    if (runsWaiver(words)) found.waiver = true;
    const dirs = pushesWithoutVerify(words);
    if (dirs) found.pushes.push(dirs);
  }
  return found;
}

// Returns the reason to refuse `command`, or null to let it through. Looks at the text only, wherever it runs.
export function shouldDeny(command) {
  const { waiver, pushes } = matches(command);
  return waiver || pushes.length > 0 ? REASON : null;
}

// True when `cwd` is in a git repo whose pre-push hook is review-gate's. When `cwd` is a repo but that cannot be
// worked out (the hooks folder is refused, or the hook cannot be read), it returns true: doubt leans to the reminder.
function gateIsSetUp(cwd) {
  try {
    git(cwd, ["rev-parse", "--git-dir"]);
  } catch {
    return false; // not a git repo (or the folder is gone): there is no gate here to skip
  }
  try {
    const hooks = hooksDir(cwd);
    if (!hooks.ok) return true;
    return hookState(path.join(hooks.dir, "pre-push")) === "ours";
  } catch {
    return true;
  }
}

// The hook's decision for Claude Code's hook input: the reason to refuse, or null to let the command through.
// The command runs in input.cwd; without a usable one, in the folder this hook was started in. A push with
// `-C <dir>` runs in that folder instead; git applies several -C options in order, each from the folder the last one
// reached, and path.resolve does the same. Refused when any of the pushes runs in a repo set up with review-gate.
export function decide(input) {
  const { waiver, pushes } = matches(input?.tool_input?.command);
  if (waiver) return REASON;
  if (pushes.length === 0) return null;
  const cwd = typeof input.cwd === "string" && input.cwd !== "" ? input.cwd : process.cwd();
  return pushes.some((dirs) => pushIsGated(cwd, dirs)) ? REASON : null;
}

// True when a push run in `cwd` with these `-C` folders lands in a repo set up with review-gate. A leading `~` is the
// home folder, as the shell would expand it. A folder holding `$` or a backtick is a shell variable or substitution
// this hook cannot follow, so doubt leans to the reminder.
function pushIsGated(cwd, dirs) {
  if (dirs.some((dir) => /[$`]/.test(dir))) return true;
  const expanded = dirs.map((dir) => (dir === "~" || dir.startsWith("~/") ? os.homedir() + dir.slice(1) : dir));
  return gateIsSetUp(path.resolve(cwd, ...expanded));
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

// Run as a hook only when started directly, not when a test imports shouldDeny or decide.
if (startedDirectly()) {
  try {
    const input = JSON.parse(fs.readFileSync(0, "utf8"));
    const reason = decide(input);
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
