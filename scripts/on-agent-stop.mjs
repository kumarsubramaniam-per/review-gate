// review-gate, Claude Code SubagentStop hook: when a /code-review agent finishes, judges its verdict and, on a
// pass, writes the pass record that the git pre-push hook looks for. Other agents are ignored.
// Always exits 0: it runs for every agent in every session where the plugin is enabled. Problems are reported as a
// one-line system message.

import fs from "node:fs";
import path from "node:path";
import { readSettings, SETTINGS_FILE } from "./config.mjs";
import {
  appendLog,
  defaultBranch,
  readJson,
  RECORD_FORMAT,
  snapshot,
  stateDir,
  worktreeRoot,
  writeJson,
} from "./state.mjs";
import { judgeReview, REASON_TEXT } from "./verdict.mjs";

const short = (sha) => (typeof sha === "string" ? sha.slice(0, 7) : "unknown");
// Synchronous write: process.exit right after an async write to a pipe can drop the message on macOS.
const say = (text) => fs.writeSync(1, `${JSON.stringify({ systemMessage: `review gate: ${text}` })}\n`);

// The first line of the review recipe (e.g. "`high effort → …`"), logged to compare with the recorded effort.
function recipeHeader(transcript) {
  try {
    const first = JSON.parse(fs.readFileSync(transcript, "utf8").split("\n", 1)[0]);
    const content = first?.message?.content;
    return typeof content === "string" ? content.split("\n", 1)[0].slice(0, 120) : null;
  } catch {
    return null;
  }
}

function main(input) {
  // Hook input is untrusted: the agent id becomes a file name, so only letters, digits, _ and - are allowed.
  const agentId = String(input.agent_id ?? "");
  const transcript = input.agent_transcript_path;
  if (!/^[\w-]+$/.test(agentId) || typeof transcript !== "string" || !transcript.endsWith(".jsonl")) return;
  // Claude Code writes these next to the agent's transcript (undocumented; if they change, no pass is recorded).
  const base = transcript.slice(0, -".jsonl".length);
  const skill = readJson(`${base}.forked-skill.json`);
  const isReview = skill !== null && typeof skill === "object" && skill.skillName === "code-review";

  const cwd = typeof input.cwd === "string" ? input.cwd : process.cwd();
  let dir;
  try {
    dir = stateDir(cwd);
  } catch {
    if (isReview) say("could not record the review (not in a git repository)");
    return;
  }
  const notePath = path.join(dir, "starts", `${agentId}.json`);
  if (!isReview) {
    fs.rmSync(notePath, { force: true });
    return;
  }

  try {
    const start = readJson(notePath);
    // Only a note in the format this version writes is trusted for its folder, commit and branch. Any other note is
    // still handed to judgeReview, which refuses it with its own reason.
    const known = start !== null && typeof start === "object" && start.format === RECORD_FORMAT;
    const repoCwd = known && typeof start.cwd === "string" ? start.cwd : cwd;
    const commit = known ? start.head : undefined;
    const branch = known ? start.branch : null;
    const meta = readJson(`${base}.meta.json`);

    // One log line per review: ids, commit, branch, effort, counts and the reason code; never the review's text.
    const log = (result) =>
      appendLog(dir, {
        event: "review",
        outcome: result.pass ? "pass" : "no-pass",
        reason: result.reason,
        commit: commit ?? null,
        branch: branch ?? null,
        effort: skill.effort ?? null,
        recipeHeader: recipeHeader(transcript),
        counts: result.counts,
        agentId,
      });

    // The project's settings come from the top folder of the worktree the review ran in. A broken settings file
    // records no pass; the message names the problem, the log keeps only the reason code.
    const settings = readSettings(worktreeRoot(repoCwd));
    if (!settings.ok) {
      log({ pass: false, reason: "settings-error", counts: null });
      say(`no pass for ${short(commit)}: ${settings.error}; fix or remove ${SETTINGS_FILE}`);
      return;
    }

    const result = judgeReview({
      start,
      now: snapshot(repoCwd),
      effort: skill.effort,
      description: meta?.description,
      message: input.last_assistant_message,
      defaultBranch: defaultBranch(repoCwd),
      settings: settings.settings,
    });
    if (result.pass) {
      writeJson(path.join(dir, "passed", `${commit}.json`), {
        format: RECORD_FORMAT,
        kind: "review",
        commit,
        agentId,
        effort: skill.effort,
        branch,
        counts: result.counts,
        reviewedAt: new Date().toISOString(),
      });
    }
    // The start note stays: a resumed review stops again and is judged from the same start.
    log(result);
    say(result.pass ? `pass recorded for ${short(commit)}` : `no pass for ${short(commit)}: ${REASON_TEXT[result.reason]}`);
  } catch (error) {
    // First line only: git's errors run over several lines, and the message must stay one line.
    say(`could not record the review (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
  }
}

try {
  main(JSON.parse(fs.readFileSync(0, "utf8")));
} catch {
  // Bad hook input: nothing to judge.
}
process.exit(0);
