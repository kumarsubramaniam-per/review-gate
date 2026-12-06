// review-gate: the owner's waiver. Lets the current commit (HEAD) be pushed without a passing local review.
// For the owner only: run it as a `!` command in Claude Code or in a normal terminal. Usage: see waiverCommand in
// push.mjs (node "<plugin data folder>/current/scripts/waive.mjs" "<reason>").

import fs from "node:fs";
import path from "node:path";
import { readSettings } from "./config.mjs";
import { isValidRecord, recordMeetsSettings, waiverCommand } from "./push.mjs";
import { appendLog, readJson, RECORD_FORMAT, snapshot, stateDir, worktreeRoot, writeJson } from "./state.mjs";

// The plugin's data folder, only to show the waiver command in messages. Run as
// <data folder>/current/scripts/waive.mjs, it is three levels up (process.argv[1] keeps the path as typed, not the
// link's target); otherwise the pre-push hook's REVIEW_GATE_DATA, if set; otherwise waiverCommand shows a placeholder.
function dataFolder() {
  const script = process.argv[1] ?? "";
  if (script.endsWith("/current/scripts/waive.mjs")) return path.resolve(script, "..", "..", "..");
  return process.env.REVIEW_GATE_DATA;
}

const fail = (text) => {
  fs.writeSync(2, `review gate: ${text}\n`);
  process.exit(1);
};

const reason = process.argv.slice(2).join(" ").trim();
if (!reason) fail(`give a reason: ${waiverCommand(dataFolder())}`);

const cwd = process.cwd();
let state;
try {
  state = snapshot(cwd);
} catch {
  fail("run this inside the repository (or one of its worktrees) on the commit to waive");
}
const { head, branch, clean } = state;
if (!clean) fail("commit or stash your changes first; a waiver covers one committed state");

try {
  const dir = stateDir(cwd);
  const file = path.join(dir, "passed", `${head}.json`);
  const existing = readJson(file);
  // Only a record the push check accepts makes a waiver unnecessary; anything else (another commit, an unknown kind,
  // another record format, or a review the project's current settings no longer accept) is replaced. With an invalid
  // settings file, no review record can be checked, so the waiver is written; the push stays refused until the file
  // is fixed.
  const loaded = readSettings(worktreeRoot(cwd));
  if (isValidRecord(existing, head) && loaded.ok && recordMeetsSettings(existing, loaded.settings)) {
    fs.writeSync(1, `review gate: ${head.slice(0, 7)} already has a pass record (${existing.kind}); nothing to waive\n`);
    process.exit(0);
  }

  writeJson(file, {
    format: RECORD_FORMAT,
    kind: "waiver",
    commit: head,
    branch,
    reason,
    waivedAt: new Date().toISOString(),
  });
  appendLog(dir, { event: "waiver", commit: head, branch, reason });
  fs.writeSync(1, `review gate: waived ${head.slice(0, 7)} on ${branch ?? "a detached HEAD"}\n`);
} catch (error) {
  fail(`could not record the waiver (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
}
