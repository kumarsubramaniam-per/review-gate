// review-gate: git state and the gate's own records. The records live in <git common dir>/review-gate/, which
// every worktree of the repo shares, so a review recorded in one worktree counts for a push from another.
//   starts/<agent id>.json   commit and tree state when an agent started
//   passed/<commit sha>.json a pass record: a passing review or the owner's waiver
//   log.jsonl                one JSON line per event (ids, commits, counts and reasons only)
// Start notes and pass records carry `format: RECORD_FORMAT`. Several plugin versions can be live on one machine, so
// a reader treats any other format as no record rather than guess what a newer or older version meant.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const RECORD_FORMAT = 1;

export function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function snapshot(cwd) {
  const head = git(cwd, ["rev-parse", "HEAD"]);
  let branch = null;
  try {
    // No --short: when a tag has the branch's name, git prints the short form as "heads/main", which would never
    // equal the default branch's name. Read the full ref and strip the prefix, as defaultBranch() does.
    const ref = git(cwd, ["symbolic-ref", "-q", "HEAD"]);
    const prefix = "refs/heads/";
    branch = ref.startsWith(prefix) ? ref.slice(prefix.length) || null : null; // anything else: treat as unknown
  } catch {
    branch = null; // detached HEAD: symbolic-ref exits non-zero
  }
  // Untracked files count: a review of a tree with stray files did not review exactly the commit.
  // --no-optional-locks: plain `git status` may rewrite the index under index.lock, which would make a commit running
  // at the same moment fail. This hook runs for every agent, so it must never take that lock.
  // --untracked-files=normal and --ignore-submodules=none: spelled out so the owner's git config
  // (status.showUntrackedFiles=no, diff.ignoreSubmodules, a submodule's ignore setting) cannot hide stray files.
  const clean =
    git(cwd, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"]) ===
    "";
  return { head, branch, clean };
}

// The remote's default branch, from refs/remotes/origin/HEAD (set by `git clone` or `git remote set-head`). Null when
// git does not know it: guessing a name such as "main" could let a review of the real default branch pass.
export function defaultBranch(cwd) {
  try {
    // No --short: it would print "origin/main" as "remotes/origin/main" when a local branch is also named origin/main.
    const ref = git(cwd, ["symbolic-ref", "refs/remotes/origin/HEAD"]);
    const prefix = "refs/remotes/origin/";
    if (!ref.startsWith(prefix)) return null; // points somewhere unexpected: treat as unknown
    return ref.slice(prefix.length) || null;
  } catch {
    return null;
  }
}

// The top folder of the worktree that `cwd` is in: where the project's settings file lives.
export function worktreeRoot(cwd) {
  return git(cwd, ["rev-parse", "--show-toplevel"]);
}

export function stateDir(cwd) {
  // Resolved here rather than with --path-format=absolute, which needs git 2.31 or newer.
  return path.join(path.resolve(cwd, git(cwd, ["rev-parse", "--git-common-dir"])), "review-gate");
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// A temp file name next to `file`, unique to this process and this call. Two hooks may write the same record at the
// same moment; with one shared temp name, one would rename the other's half-written file or find it gone. The same
// folder keeps the rename atomic (a rename across file systems is not).
export function tempName(file) {
  return `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Write then rename, so a reader never sees a half-written record.
  const tmp = tempName(file);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true }); // leave no stray temp file behind
    throw error;
  }
}

export function appendLog(dir, event) {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, "log.jsonl"), `${JSON.stringify({ time: new Date().toISOString(), ...event })}\n`);
}

export function pruneStartNotes(dir, maxAgeMs, nowMs) {
  const starts = path.join(dir, "starts");
  let names;
  try {
    names = fs.readdirSync(starts);
  } catch {
    return;
  }
  for (const name of names) {
    const file = path.join(starts, name);
    try {
      if (fs.statSync(file).mtimeMs < nowMs - maxAgeMs) fs.rmSync(file, { force: true });
    } catch {
      // Another hook may have removed it meanwhile.
    }
  }
}
