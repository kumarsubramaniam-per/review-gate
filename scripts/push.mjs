// review-gate: decides whether a push may go ahead. Pure functions (lookups are passed in), so the rules are
// unit-tested in push.test.ts; check-push.mjs wires them to git and the gate's records.

import { RECORD_FORMAT } from "./state.mjs";
import { isAcceptedEffort } from "./verdict.mjs";

const ZERO = /^0+$/;

// Git gives the pre-push hook one line per ref: <local ref> <local sha> <remote ref> <remote sha>.
export function parsePushLines(stdin) {
  return stdin
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const fields = line.trim().split(" ");
      if (fields.length !== 4) throw new Error("unexpected pre-push input");
      const [localRef, localSha, remoteRef, remoteSha] = fields;
      return { localRef, localSha, remoteRef, remoteSha };
    });
}

// A pass record counts only for the commit it names, only as a passing review or the owner's waiver, and only in the
// record format this version writes (another version's record is treated as no record).
export function isValidRecord(record, commit) {
  return (
    record !== null &&
    typeof record === "object" &&
    record.format === RECORD_FORMAT &&
    (record.kind === "review" || record.kind === "waiver") &&
    record.commit === commit
  );
}

// A valid record is checked again against the project's settings at push time: a review recorded before the minimum
// effort was raised, or before a severity was added to blockOn, no longer counts. The owner's waiver always counts.
// Missing or unreadable effort or counts never count (fail closed).
const SEVERITIES = ["important", "pre_existing", "nit"];
const isCount = (n) => Number.isInteger(n) && n >= 0;

export function recordMeetsSettings(record, settings) {
  if (record.kind === "waiver") return true;
  if (!isAcceptedEffort(record.effort, settings.minEffort)) return false;
  const counts = record.counts;
  if (counts === null || typeof counts !== "object") return false;
  if (!SEVERITIES.every((severity) => isCount(counts[severity]))) return false;
  return settings.blockOn.every((severity) => counts[severity] === 0);
}

// Only the tip of each pushed ref needs a pass record: the review covers the whole branch below it. Where it is pushed
// does not matter: keeping direct pushes off the default branch is the job of the git host's branch protection, not
// this gate. Each refused commit carries a reason: "no-record" (none, or not a valid one) or "below-settings" (a valid
// review record that the current settings no longer accept).
export function checkPush(refs, { resolveCommit, readRecord, settings }) {
  const missing = [];
  for (const { localRef, localSha } of refs) {
    if (ZERO.test(localSha)) continue; // a deletion pushes no code
    const commit = resolveCommit(localSha); // an annotated tag resolves to the commit it points to
    const record = readRecord(commit);
    if (!isValidRecord(record, commit)) missing.push({ commit, localRef, reason: "no-record" });
    else if (!recordMeetsSettings(record, settings)) missing.push({ commit, localRef, reason: "below-settings" });
  }
  return { allowed: missing.length === 0, missing };
}

// The reason code of the last failed review of `commit` in the gate's log, or null if there is none.
export function lastNoPassReason(logText, commit) {
  let reason = null;
  for (const line of logText.split("\n")) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event?.event === "review" && event.outcome === "no-pass" && event.commit === commit) reason = event.reason;
  }
  return reason;
}

// The command the owner runs to waive a commit. The plugin's scripts are reached through the `current` link in its
// data folder, which stays put when the plugin is updated. Without a known data folder, a placeholder is shown.
export function waiverCommand(dataDir) {
  const folder = dataDir ? dataDir : "<plugin data folder>";
  return `node "${folder}/current/scripts/waive.mjs" "<reason>"`;
}
