// review-gate remove, run by /review-gate:remove from the project folder:
//   node "<plugin root>/scripts/remove.mjs" [--data-dir "<plugin data folder>"] [--purge]
// Deletes the project's pre-push hook if review-gate wrote it (a hook without our marker is left alone and the
// command refuses). With --purge it also deletes the gate's records (<git common dir>/review-gate/: pass records,
// start notes and the log), and nothing else. Then it lists the next steps to take the plugin away completely; the
// data folder, if given, is named in the last one. Exit 0 on success, 1 on refusal.

import fs from "node:fs";
import path from "node:path";
import { hookState, hooksDir } from "./hook-file.mjs";
import { stateDir, worktreeRoot } from "./state.mjs";

const out = (text) => fs.writeSync(1, `${text}\n`);
const refuse = (reason) => {
  fs.writeSync(2, `review gate: ${reason}\n`);
  process.exit(1);
};

// Arguments, in any order and each at most once: --purge, and --data-dir followed by a folder. An empty folder
// counts as not given: the skill passes "${CLAUDE_PLUGIN_DATA}", which is empty if Claude Code does not set it, and
// removing the hook should still work then (the data folder is only named in the last step).
const USAGE = 'usage: remove.mjs [--data-dir "<plugin data folder>"] [--purge] (run it through /review-gate:remove)';
let purge = false;
let sawDataDir = false;
let dataDir = null;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--purge" && !purge) {
    purge = true;
  } else if (args[i] === "--data-dir" && !sawDataDir && i + 1 < args.length) {
    sawDataDir = true;
    if (args[i + 1] !== "") dataDir = path.resolve(args[i + 1]);
    i++; // the folder was the next word
  } else {
    refuse(USAGE);
  }
}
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
  // A symlink counts as someone else's hook (see hookState), even a dangling one.
  const state = hookState(file);
  if (state === "absent") {
    out(`review gate: no pre-push hook at ${file}; nothing to remove there`);
  } else if (state === "ours") {
    fs.rmSync(file);
    out(`review gate: removed the pre-push hook at ${file}`);
  } else {
    refuse(`${file} is not a hook review-gate wrote (or is a symlink); left untouched (take the gate's lines out of it by hand)`);
  }

  if (purge) {
    const dir = stateDir(cwd);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      out(`review gate: deleted the gate's records at ${dir}`);
    } else {
      out(`review gate: no records at ${dir}; nothing to delete there`);
    }
  }
} catch (error) {
  refuse(`could not remove (${error && error.code ? error.code : "unknown error"})`);
}

// The plugin's published id is review-gate@<marketplace>; the marketplace is kumarsubramaniam-per.
out("To take the plugin away completely:");
out("  1. Run /review-gate:remove in each other project that uses it.");
out("  2. In Claude Code, run: /plugin uninstall review-gate@kumarsubramaniam-per");
out("  3. Then run: /plugin marketplace remove kumarsubramaniam-per");
out(
  `  4. Delete ${dataDir ? `the data folder ${dataDir}` : "the plugin's data folder under ~/.claude/plugins/data/"}` +
    " if it is still there.",
);
process.exit(0);
