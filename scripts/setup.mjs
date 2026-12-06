// review-gate setup, run by /review-gate:setup from the project folder:
//   node "<plugin root>/scripts/setup.mjs" --data-dir "<plugin data folder>"
// Writes the project's git pre-push hook (see hook-file.mjs), points <data folder>/current at this plugin version,
// and prints the settings in force and the owner's waiver command. Running it again rewrites our own hook, which is
// how a new data folder path gets in. It never overwrites a hook it did not write. Exit 0 on success, 1 on refusal.

import fs from "node:fs";
import path from "node:path";
import { readSettings, SETTINGS_FILE } from "./config.mjs";
import { chainInstructions, hookState, hooksDir, prePushScript } from "./hook-file.mjs";
import { linkCurrent } from "./paths.mjs";
import { waiverCommand } from "./push.mjs";
import { tempName, worktreeRoot } from "./state.mjs";

const out = (text) => fs.writeSync(1, `${text}\n`);
const refuse = (reason, details) => {
  fs.writeSync(2, `review gate: ${reason}\n${details ? `${details}\n` : ""}`);
  process.exit(1);
};

// Arguments: exactly `--data-dir <folder>`, with a non-empty folder.
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--data-dir" || !args[1]) {
  refuse('usage: setup.mjs --data-dir "<plugin data folder>" (run it through /review-gate:setup)');
}
// Absolute, because the hook runs from whichever worktree is pushing.
const dataDir = path.resolve(args[1]);
const pluginRoot = path.resolve(import.meta.dirname, "..");
const cwd = process.cwd();

let root;
try {
  root = worktreeRoot(cwd);
} catch {
  refuse("not inside a git worktree; run /review-gate:setup from the project folder");
}

// The chain-by-hand lines are offered only when a hook folder exists but is not ours to write; any other error has
// nothing to chain into.
const hooks = hooksDir(cwd);
if (!hooks.ok) refuse(hooks.error, hooks.outside ? chainInstructions(dataDir, "the pre-push hook in that folder") : "");
const file = path.join(hooks.dir, "pre-push");

try {
  // Only a missing hook or our own plain file may be (re)written; a symlink or anyone else's hook is left alone.
  if (hookState(file) === "foreign") {
    refuse(`${file} is not a hook review-gate wrote (or is a symlink); left untouched`, chainInstructions(dataDir, file));
  }
  // Write under a temp name and rename, so a push running now sees the old hook or the new one, never half of one.
  fs.mkdirSync(hooks.dir, { recursive: true });
  const tmp = tempName(file);
  try {
    fs.writeFileSync(tmp, prePushScript(dataDir));
    fs.chmodSync(tmp, 0o755); // set after writing, so the umask cannot take the execute bits away
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
} catch (error) {
  refuse(`could not install the hook (${error && error.code ? error.code : "unknown error"})`);
}

// The hook is in place; it finds the plugin through <data folder>/current. Until that link exists every push is
// refused (the hook says the plugin is not found), and the SessionStart hook makes the link at the next session.
let linked;
try {
  linked = linkCurrent(dataDir, pluginRoot);
} catch (error) {
  const why = error instanceof Error ? error.message.split("\n")[0] : String(error);
  refuse(
    `installed the pre-push hook at ${file}, but could not link the plugin (${why}); ` +
      "start a Claude Code session or re-run /review-gate:setup",
  );
}

// Something else sits at <data folder>/current (a folder or a plain file). It is never deleted, so setup stops here.
if (linked === "not-a-link") {
  const current = path.join(dataDir, "current");
  refuse(`${current} is not a link the plugin made; move it away and run /review-gate:setup again`);
}

out(`review gate: installed the pre-push hook at ${file}`);
out(`It runs ${path.join(dataDir, "current", "scripts", "check-push.mjs")} (now linked to ${pluginRoot}).`);

// The settings file is optional; an invalid one does not stop setup, but every push is refused until it is fixed.
const loaded = readSettings(root);
if (loaded.ok) {
  const { minEffort, blockOn, gateEveryone } = loaded.settings;
  out(
    `Settings in force: minEffort ${minEffort}, blockOn [${blockOn.join(", ")}], gateEveryone ${gateEveryone}` +
      ` (from ${SETTINGS_FILE} or the defaults)`,
  );
} else {
  out(`Settings error: ${loaded.error}; fix or remove ${SETTINGS_FILE} (pushes are refused until then)`);
}
out(`Waiver (owner only): ${waiverCommand(dataDir)}`);
process.exit(0);
