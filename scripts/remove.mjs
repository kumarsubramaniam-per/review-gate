// review-gate remove, run by /review-gate:remove from the project folder:
//   node "<plugin root>/scripts/remove.mjs" [--purge]
// Deletes the project's pre-push hook if review-gate wrote it (a hook without our marker is left alone and the
// command refuses). With --purge it also deletes the gate's records (<git common dir>/review-gate/: pass records,
// start notes and the log), and nothing else. Then it prints the steps left to take the plugin away completely.
// Exit 0 on success, 1 on refusal.

import fs from "node:fs";
import path from "node:path";
import { hooksDir, isOurHook } from "./hook-file.mjs";
import { stateDir, worktreeRoot } from "./state.mjs";

const out = (text) => fs.writeSync(1, `${text}\n`);
const refuse = (reason) => {
  fs.writeSync(2, `review gate: ${reason}\n`);
  process.exit(1);
};

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--purge")) {
  refuse("usage: remove.mjs [--purge] (run it through /review-gate:remove)");
}
const purge = args[0] === "--purge";
const cwd = process.cwd();

try {
  worktreeRoot(cwd);
} catch {
  refuse("not inside a git worktree; run /review-gate:remove from the project folder");
}

const hooks = hooksDir(cwd);
if (!hooks.ok) refuse(hooks.error);
const file = path.join(hooks.dir, "pre-push");

try {
  if (!fs.existsSync(file)) {
    out(`review gate: no pre-push hook at ${file}; nothing to remove there`);
  } else if (isOurHook(file)) {
    fs.rmSync(file);
    out(`review gate: removed the pre-push hook at ${file}`);
  } else {
    refuse(`${file} was not written by review-gate; left untouched (take the gate's lines out of it by hand)`);
  }

  if (purge) {
    const dir = stateDir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
    out(`review gate: deleted the gate's records at ${dir}`);
  }
} catch (error) {
  refuse(`could not remove (${error && error.code ? error.code : "unknown error"})`);
}

out("To take the plugin away completely:");
out("  1. Run /review-gate:remove in each other project that uses it.");
out("  2. In Claude Code, run: /plugin uninstall review-gate@kumarsubramaniam-per");
out("  3. Delete the plugin data folder if it is still there: ~/.claude/plugins/data/review-gate-kumarsubramaniam-per");
process.exit(0);
