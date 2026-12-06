// review-gate settings: reads and checks the optional per-project file `.claude/review-gate.json`.
// A missing file means the defaults. Anything wrong with the file (bad JSON, an unknown key, a wrong type or an
// unknown value) is a settings error, so the gate fails closed instead of guessing what the owner meant.

import fs from "node:fs";
import path from "node:path";

export const SETTINGS_FILE = ".claude/review-gate.json";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const SEVERITIES = ["important", "pre_existing", "nit"];

// Frozen (list included) so no caller can change the defaults by accident; callers get copies.
export const DEFAULT_SETTINGS = Object.freeze({
  minEffort: "medium",
  blockOn: Object.freeze(["important", "pre_existing"]),
  gateEveryone: true,
});

// Every error is one line that starts with the file name. Only the offending key is named, never file content.
function fail(problem) {
  return { ok: false, error: `${SETTINGS_FILE}: ${problem}` };
}

// `text` is the file's content, or null when there is no file.
export function parseSettings(text) {
  // A fresh copy of the defaults; any key the file sets replaces its default below.
  const settings = {
    minEffort: DEFAULT_SETTINGS.minEffort,
    blockOn: [...DEFAULT_SETTINGS.blockOn],
    gateEveryone: DEFAULT_SETTINGS.gateEveryone,
  };
  if (text === null) return { ok: true, settings };

  // JSON.parse rejects a leading byte-order mark; it is deliberately not stripped, so the error is the same everywhere.
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return fail("not valid JSON (a byte-order mark at the start also counts as invalid)");
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return fail("must be a JSON object, like {} or {\"minEffort\": \"high\"}");
  }

  for (const [key, value] of Object.entries(data)) {
    if (key === "minEffort") {
      if (!EFFORTS.includes(value)) return fail(`"minEffort" must be one of: ${EFFORTS.join(", ")}`);
      settings.minEffort = value;
    } else if (key === "blockOn") {
      if (!Array.isArray(value)) return fail(`"blockOn" must be a list of: ${SEVERITIES.join(", ")}`);
      // Duplicate entries are harmless, so they are allowed.
      for (const severity of value) {
        if (!SEVERITIES.includes(severity)) {
          return fail(`"blockOn" may only contain: ${SEVERITIES.join(", ")}`);
        }
      }
      settings.blockOn = [...value];
    } else if (key === "gateEveryone") {
      if (typeof value !== "boolean") return fail('"gateEveryone" must be true or false');
      settings.gateEveryone = value;
    } else {
      // JSON.stringify quotes the key and escapes anything odd in it, so the message stays on one line.
      return fail(`unknown setting ${JSON.stringify(key)} (allowed: minEffort, blockOn, gateEveryone)`);
    }
  }
  return { ok: true, settings };
}

// Reads the settings file from the top folder of a worktree.
export function readSettings(worktreeRoot) {
  let text;
  try {
    text = fs.readFileSync(path.join(worktreeRoot, SETTINGS_FILE), "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return parseSettings(null);
    // Any other read error (a folder in its place, no permission, ...) fails closed.
    return fail(`could not be read (${error && error.code ? error.code : "unknown error"})`);
  }
  return parseSettings(text);
}
