// review-gate: the project's git pre-push hook file, shared by setup.mjs (which writes it) and remove.mjs (which
// deletes it). The hook is a short sh script that runs <plugin data folder>/current/scripts/check-push.mjs; the
// `current` link is kept pointing at the installed plugin version by the SessionStart hook (see paths.mjs).
// Only a hook whose second line is MARKER counts as ours: anything else is someone else's and is never touched.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { git, worktreeRoot } from "./state.mjs";

export const MARKER = "# managed by review-gate";

const NODE_NOT_FOUND = "review gate: node not found on PATH; push refused (run git from a shell where node works)";
const PLUGIN_NOT_FOUND =
  "review gate: review-gate plugin not found; install it, start a Claude Code session, or run /review-gate:remove";

// Quotes a value for sh: wrap it in single quotes, inside which nothing is special, and write each ' as '\''
// (close the quote, an escaped quote, open again).
export function shellQuote(s) {
  return `'${s.replaceAll("'", "'\\''")}'`;
}

// The hook's full text. Both checks print one line to stderr and exit 1, so a push is refused (fail closed) when
// node is missing or the plugin is gone. `[ -f ... ]` follows the `current` link, so a dangling link fails it too.
export function prePushScript(dataDir) {
  return [
    "#!/bin/sh",
    MARKER,
    `REVIEW_GATE_DATA=${shellQuote(dataDir)}`,
    "if ! command -v node >/dev/null 2>&1; then",
    `  echo "${NODE_NOT_FOUND}" >&2`,
    "  exit 1",
    "fi",
    'if [ ! -f "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" ]; then',
    `  echo "${PLUGIN_NOT_FOUND}" >&2`,
    "  exit 1",
    "fi",
    "export REVIEW_GATE_DATA",
    'exec node "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" "$@"',
    "",
  ].join("\n");
}

// What is at the hook's path: "absent" (nothing at all), "ours" (a plain file whose second line is MARKER) or
// "foreign" (anything else). lstat looks at the path itself without following a link, so a symlink, even a dangling
// one or one to a marked file, is foreign: setup only ever writes a plain file, and a link may be a hook manager's.
// Throws if the path cannot be examined or read (no permission, say), so callers fail closed.
export function hookState(file) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return "absent";
    throw error;
  }
  if (!stat.isFile()) return "foreign";
  return fs.readFileSync(file, "utf8").split("\n")[1] === MARKER ? "ours" : "foreign";
}

// How to add the gate to a hook we may not touch: the lines for its end. Used in refusals; the person decides.
export function chainInstructions(dataDir, file) {
  return [
    `To add the gate by hand, put these lines at the end of ${file} (it must be executable and must not read its`,
    "standard input before them, since git passes the pushed refs there):",
    `  REVIEW_GATE_DATA=${shellQuote(dataDir)}`,
    "  export REVIEW_GATE_DATA",
    '  exec node "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" "$@"',
  ].join("\n");
}

// The real path of `p`, or of its deepest existing parent with the rest added back, so two spellings of the same
// folder (macOS's /var and /private/var, say) compare equal even when the end of the path does not exist yet.
function realish(p) {
  const rest = [];
  let current = path.resolve(p);
  for (;;) {
    try {
      return path.join(fs.realpathSync(current), ...rest);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(p);
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

// The folder git runs this clone's hooks from. Refuses when core.hooksPath (local, global or system config) points
// outside the clone's git folder: such a folder is shared with other repos or checked in, and not ours to write.
// That refusal alone carries `outside: true`, so setup can offer the lines to add the gate by hand.
export function hooksDir(cwd) {
  let common;
  try {
    // Resolved here rather than with --path-format=absolute, which needs git 2.31 or newer. In a linked worktree
    // this is the main repo's git folder, whose hooks every worktree uses.
    common = path.resolve(cwd, git(cwd, ["rev-parse", "--git-common-dir"]));
  } catch {
    return { ok: false, error: "not inside a git repository; run this from the project folder" };
  }

  let configured = "";
  try {
    configured = git(cwd, ["config", "--get", "core.hooksPath"]);
  } catch (error) {
    // `git config --get` exits 1 when the key is unset; anything else is a real error.
    if (error.status !== 1) return { ok: false, error: "could not read git's core.hooksPath setting" };
  }

  if (!configured) {
    return { ok: true, dir: path.resolve(cwd, git(cwd, ["rev-parse", "--git-path", "hooks"])) };
  }

  // Git reads a relative core.hooksPath from the worktree's top folder, and expands a leading ~/ (this user's home)
  // and ~user/ (another user's home). ~/ is expanded here the same way, so the check below sees the folder git uses.
  // ~user/ is not: Node has no plain way to find another user's home, so setup refuses rather than guess.
  let wanted = configured;
  if (wanted.startsWith("~/")) wanted = path.join(os.homedir(), wanted.slice(2));
  else if (wanted.startsWith("~")) {
    return {
      ok: false,
      error: "core.hooksPath uses ~user/, which setup cannot check; set it to an absolute path or unset it",
    };
  }
  let dir;
  try {
    dir = path.resolve(worktreeRoot(cwd), wanted);
  } catch {
    return { ok: false, error: "could not find the worktree's top folder" };
  }

  const inside = path.relative(realish(common), realish(dir));
  // `inside` is "" for the git folder itself and starts with a ".." step for anything outside it.
  if (inside.split(path.sep)[0] !== ".." && !path.isAbsolute(inside)) return { ok: true, dir };
  return {
    ok: false,
    outside: true,
    error: `git's core.hooksPath (${configured}) points outside this clone's git folder; not writing a hook there`,
  };
}
