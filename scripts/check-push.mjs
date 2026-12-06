// review-gate, run by the project's git pre-push hook on every push. Refuses the push (exit 1) unless the tip of every
// pushed ref has a pass record: a passing local /code-review or the owner's waiver. Any error also refuses.
// Git runs the hook in the top folder of the worktree being pushed from, so the project's settings are read there.
// The hook sets REVIEW_GATE_DATA to the plugin's data folder, used here only to show the waiver command.
// Output uses fs.writeSync: process.exit right after an async write to a pipe can drop it on macOS.

import fs from "node:fs";
import path from "node:path";
import { readSettings, SETTINGS_FILE } from "./config.mjs";
import { checkPush, lastNoPassReason, parsePushLines, waiverCommand } from "./push.mjs";
import { appendLog, git, readJson, stateDir, worktreeRoot } from "./state.mjs";
import { REASON_TEXT } from "./verdict.mjs";

const cwd = process.cwd();

// One log line per push: commits, refs, outcome and reason codes only.
function logQuietly(event) {
  try {
    appendLog(stateDir(cwd), event);
  } catch {
    // The log is for people; failing to write it must not change the outcome.
  }
}

function refuse(text) {
  fs.writeSync(2, `${text}\n`);
  process.exit(1);
}

try {
  // Git writes the refs being pushed to the hook's stdin; read them all before deciding anything.
  const stdin = fs.readFileSync(0, "utf8");

  // An invalid settings file refuses every push, from Claude Code or not: the owner's intent is unknown.
  const loaded = readSettings(worktreeRoot(cwd));
  if (!loaded.ok) {
    logQuietly({ event: "push", outcome: "refused", reason: "settings-error" }); // never the error text
    refuse(`review gate: push refused: ${loaded.error}; fix or remove ${SETTINGS_FILE}`);
  }
  const { minEffort, gateEveryone } = loaded.settings;

  // With gateEveryone false, only pushes run by Claude Code (which sets CLAUDECODE=1) are gated.
  if (!gateEveryone && process.env.CLAUDECODE !== "1") {
    logQuietly({ event: "push", outcome: "not-gated" });
    process.exit(0);
  }

  const refs = parsePushLines(stdin);
  const dir = stateDir(cwd);
  const commits = [];
  const result = checkPush(refs, {
    resolveCommit: (sha) => {
      const commit = git(cwd, ["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]);
      commits.push(commit);
      return commit;
    },
    readRecord: (commit) => readJson(path.join(dir, "passed", `${commit}.json`)),
    // Review records are re-checked against the settings now in force, not those when the review ran.
    settings: loaded.settings,
  });
  logQuietly({
    event: "push",
    outcome: result.allowed ? "allowed" : "refused",
    remoteRefs: refs.map((r) => r.remoteRef),
    commits,
    missing: result.missing.map((m) => m.commit),
  });
  if (!result.allowed) {
    let logText = "";
    try {
      logText = fs.readFileSync(path.join(dir, "log.jsonl"), "utf8");
    } catch {
      // No log yet.
    }
    const lines = ["review gate: push refused."];
    for (const { commit, localRef, reason: problem } of result.missing) {
      if (problem === "below-settings") {
        const settingsLine = `pass record does not meet the current settings (${SETTINGS_FILE})`;
        lines.push(`  ${commit.slice(0, 7)} (${localRef}): ${settingsLine}`);
        continue;
      }
      const reason = lastNoPassReason(logText, commit);
      // Object.hasOwn: a reason read from the log is only a string, and "constructor" must not find Object's.
      const why = reason && Object.hasOwn(REASON_TEXT, reason) ? `; last review: ${REASON_TEXT[reason]}` : "";
      lines.push(`  ${commit.slice(0, 7)} (${localRef}): no pass record${why}`);
    }
    lines.push(
      `Run /code-review (${minEffort} or higher) on a clean, committed branch, or have the owner waive this commit: ` +
        waiverCommand(process.env.REVIEW_GATE_DATA),
    );
    refuse(lines.join("\n"));
  }
  process.exit(0);
} catch (error) {
  logQuietly({ event: "push", outcome: "refused", reason: "error" }); // never the error text
  // One line: the first line of the error's message.
  refuse(`review gate: push refused: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
}
