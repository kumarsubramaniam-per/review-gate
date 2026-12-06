import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Test helper (not a test): throwaway git repos under the OS temp folder, so the review gate's tests never touch this
// repo's own .git. Content is made-up neutral text.

const run = (cwd: string, args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-"));
  run(dir, ["init", "-q", "-b", "feature"]);
  run(dir, ["config", "user.name", "Test"]);
  run(dir, ["config", "user.email", "test@example.com"]);
  run(dir, ["config", "commit.gpgsign", "false"]);
  run(dir, ["config", "tag.gpgsign", "false"]);
  let counter = 0;
  const commit = (message: string) => {
    counter += 1;
    fs.writeFileSync(path.join(dir, `file-${counter}.txt`), `sample text ${counter}\n`);
    run(dir, ["add", "-A"]);
    run(dir, ["commit", "-q", "-m", message]);
    return run(dir, ["rev-parse", "HEAD"]);
  };
  commit("initial");
  return {
    dir,
    commit,
    run: (args: string[]) => run(dir, args),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

// Tells git that origin's default branch is `branch`, as `git clone` or `git remote set-head origin --auto` would.
// The gate refuses to judge a review when git does not know the default branch, so tests that expect a pass call this.
// Only the two refs are written: no remote is configured and nothing is fetched.
export function setOriginHead(repoDir: string, branch = "main") {
  run(repoDir, ["update-ref", `refs/remotes/origin/${branch}`, "HEAD"]);
  run(repoDir, ["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${branch}`]);
}

export function makeBareRemote() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-remote-"));
  run(dir, ["init", "-q", "--bare"]);
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

// Installs a stand-in `pre-push` hook in a throwaway repo: it runs this folder's check-push.mjs with REVIEW_GATE_DATA
// set to `dataDir`, as the real hook (installed by setup) does. Worktrees share the repo's hooks folder. core.hooksPath
// is set locally so a global core.hooksPath on the test machine cannot bypass the stand-in hook.
export function installTestHook(repoDir: string, dataDir: string) {
  const hooks = path.join(path.resolve(repoDir, run(repoDir, ["rev-parse", "--git-common-dir"])), "hooks");
  fs.mkdirSync(hooks, { recursive: true });
  const checkPush = path.join(import.meta.dirname, "check-push.mjs");
  const file = path.join(hooks, "pre-push");
  fs.writeFileSync(
    file,
    `#!/bin/sh\nexport REVIEW_GATE_DATA="${dataDir}"\nexec node "${checkPush}" "$@"\n`,
  );
  fs.chmodSync(file, 0o755);
  run(repoDir, ["config", "core.hooksPath", hooks]);
}
