// review-gate: the `current` link in the plugin's data folder. Each project's git pre-push hook runs the fixed path
// <data folder>/current/scripts/check-push.mjs, so it keeps working after a plugin update moves the plugin to a new
// folder: the SessionStart hook (on-session-start.mjs) points `current` at the installed version every session.
// The data folder is always given (Claude Code's CLAUDE_PLUGIN_DATA, or setup's --data-dir); it is never worked out
// from the plugin root's path, whose shape differs between install kinds.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Points <dataDir>/current at pluginRoot and returns "linked". Returns "not-a-link", changing nothing, when `current`
// exists and is not a symbolic link (so not one the plugin made). Throws on any other failure.
export function linkCurrent(dataDir, pluginRoot) {
  const target = path.resolve(pluginRoot); // absolute, so the link works whoever follows it from wherever
  fs.mkdirSync(dataDir, { recursive: true });
  const current = path.join(dataDir, "current");

  // Never delete what the plugin did not make: a `current` that is not a symbolic link is left alone.
  let existing = null;
  try {
    existing = fs.lstatSync(current); // lstat looks at the link itself, so a dangling link still counts
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (existing && !existing.isSymbolicLink()) return "not-a-link";

  // Make the new link under a temp name unique to this process and call, then rename it over `current`. On macOS
  // and Linux a rename replaces the old link in one step, so a push running at that moment sees either the old
  // version or the new one, never no link at all.
  const tmp = path.join(dataDir, `current.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  fs.symlinkSync(target, tmp);
  try {
    fs.renameSync(tmp, current);
  } catch (error) {
    fs.rmSync(tmp, { force: true }); // leave no stray temp link behind (rm removes the link, not what it points at)
    throw error;
  }
  return "linked";
}
