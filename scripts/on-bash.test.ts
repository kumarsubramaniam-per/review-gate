// Tests for on-bash.mjs, the PreToolUse reminder that stops Claude running the owner's waiver or
// `git push --no-verify`. shouldDeny is tested directly; the script is run with made-up hook input.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prePushScript } from "./hook-file.mjs";
import { shouldDeny } from "./on-bash.mjs";
import { makeRepo } from "./test-repo";

const SCRIPT = path.join(import.meta.dirname, "on-bash.mjs");

// Every run gets an empty global git config and no system config, so a core.hooksPath on the test machine cannot
// change whether the folder counts as set up.
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-gitconfig-"));
const emptyGitConfig = path.join(configDir, "gitconfig");
fs.writeFileSync(emptyGitConfig, "");
afterAll(() => fs.rmSync(configDir, { recursive: true, force: true }));
const isolatedEnv = { ...process.env, GIT_CONFIG_GLOBAL: emptyGitConfig, GIT_CONFIG_NOSYSTEM: "1" };

// Runs the hook with `stdin`, started from `cwd` (by default a folder outside any git repo).
const runHook = (stdin: string, cwd = os.tmpdir()) =>
  spawnSync("node", [SCRIPT], { input: stdin, cwd, encoding: "utf8", env: isolatedEnv });
// Hook input for a Bash command run in `cwd`.
const bashInput = (command: string, cwd?: string) =>
  JSON.stringify({ tool_name: "Bash", tool_input: { command }, ...(cwd === undefined ? {} : { cwd }) });

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-bash-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// A throwaway repo, with review-gate's real pre-push hook written into it when `setUp` is true.
const repo = (setUp: boolean) => {
  const r = makeRepo();
  cleanups.push(r.cleanup);
  if (setUp) {
    const file = path.join(r.dir, ".git", "hooks", "pre-push");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, prePushScript(path.join(tempDir(), "data")));
    fs.chmodSync(file, 0o755);
  }
  return r;
};
const denied = (stdout: string) => JSON.parse(stdout).hookSpecificOutput.permissionDecision === "deny";

describe("shouldDeny", () => {
  it.each([
    'node ~/x/current/scripts/waive.mjs "r"',
    "cd a && node ./waive.mjs r",
    "git push --no-verify",
    "git push origin feature --no-verify",
    "git -C repo push --no-verify",
    // A few more shapes of the same commands.
    "FOO=1 node waive.mjs reason",
    "/usr/local/bin/node 'scripts/waive.mjs' reason",
    "echo hi; git push --no-verify",
    "true || git push --no-verify",
    "ls\ngit push --no-verify",
    '/usr/bin/git -c "core.x=1" push --no-verify origin',
    // Git accepts any unique start of a long option, so these are --no-verify too.
    "git push --no-verif",
    "git push origin --no-v feature",
    "git push --no-verify=1",
    // Options before the subcommand that take their value as the next word.
    "git --git-dir .git push --no-verify",
    "git --work-tree . push --no-verify",
    "git --namespace ns push --no-verify",
    "git -C a -C b push --no-verify",
  ])("denies %j", (command) => {
    expect(shouldDeny(command)).toMatch(/^review gate: the waiver and git push --no-verify are for the owner/);
  });

  it.each([
    "git push",
    "git push -n",
    "git commit --no-verify",
    "echo waive",
    "cat scripts/waive.mjs",
    "npm test",
    // --no-verify belongs to another command in the chain, and waive.mjs is not run by node.
    "git push && git commit --no-verify",
    "git commit --no-verify | git push",
    "node other.mjs && cat waive.mjs",
    "git log push --no-verify-ish",
    // Too short to be only --no-verify, or another push option.
    "git push --no",
    "git push --no-thin origin feature",
    "git push --no-verify-ish",
  ])("allows %j", (command) => {
    expect(shouldDeny(command)).toBeNull();
  });

  it("gives the exact reason text", () => {
    expect(shouldDeny("git push --no-verify")).toBe(
      "review gate: the waiver and git push --no-verify are for the owner to run themselves (for example as a ! " +
        "command); ask the owner instead.",
    );
  });

  it("returns null for anything that is not a string", () => {
    expect(shouldDeny(undefined as unknown as string)).toBeNull();
    expect(shouldDeny(42 as unknown as string)).toBeNull();
  });
});

describe("on-bash.mjs script", () => {
  it("prints nothing and exits 0 for input that is not JSON", () => {
    const result = runHook("not json");
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("prints nothing and exits 0 when there is no tool_input.command", () => {
    for (const input of [{}, { tool_name: "Bash" }, { tool_name: "Bash", tool_input: {} }]) {
      const result = runHook(JSON.stringify(input));
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("");
    }
  });

  it("prints nothing and exits 0 for an unrelated command, even in a set-up repo", () => {
    const r = repo(true);
    const result = runHook(bashInput("git push", r.dir));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("prints a PreToolUse deny decision for git push --no-verify in a repo set up with review-gate", () => {
    const r = repo(true);
    const result = runHook(bashInput("git push --no-verify", r.dir));
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: shouldDeny("git push --no-verify"),
      },
    });
  });

  it("uses the folder it was started in when the input has no usable cwd", () => {
    const r = repo(true);
    for (const cwd of [undefined, 42, ""]) {
      const input = JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push --no-verify" }, cwd });
      const result = runHook(input, r.dir);
      expect(result.status).toBe(0);
      expect(denied(result.stdout)).toBe(true);
    }
  });

  it("lets git push --no-verify through in a repo that never ran setup", () => {
    const r = repo(false);
    const result = runHook(bashInput("git push --no-verify", r.dir));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("lets git push --no-verify through in a repo whose pre-push is someone else's", () => {
    const r = repo(false);
    const file = path.join(r.dir, ".git", "hooks", "pre-push");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "#!/bin/sh\nexit 0\n");
    const result = runHook(bashInput("git push --no-verify", r.dir));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("lets git push --no-verify through in a folder that is not a git repo", () => {
    const dir = tempDir();
    const result = runHook(bashInput("git push --no-verify", dir), dir);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("denies git push --no-verify in a repo whose hook folder cannot be worked out", () => {
    // core.hooksPath outside the clone: hooksDir refuses, so whether the gate is set up is unknown; doubt denies.
    const r = repo(false);
    r.run(["config", "core.hooksPath", ".githooks"]);
    const result = runHook(bashInput("git push --no-verify", r.dir));
    expect(result.status).toBe(0);
    expect(denied(result.stdout)).toBe(true);
  });

  it("denies git push --no-verify run with --git-dir in a set-up repo", () => {
    const r = repo(true);
    const result = runHook(bashInput("git --git-dir .git push --no-verify", r.dir));
    expect(result.status).toBe(0);
    expect(denied(result.stdout)).toBe(true);
  });

  it("denies git push --no-verify after --config-env (value as a separate word or joined) in a set-up repo", () => {
    const r = repo(true);
    for (const command of [
      "git --config-env core.x=V push --no-verify",
      "git --config-env=core.x=V push --no-verify",
    ]) {
      const result = runHook(bashInput(command, r.dir));
      expect(result.status).toBe(0);
      expect(denied(result.stdout)).toBe(true);
    }
  });

  it("follows -C to a set-up repo when the hook runs in a folder that is not a git repo", () => {
    const r = repo(true);
    const dir = tempDir();
    const result = runHook(bashInput(`git -C ${r.dir} push --no-verify`, dir), dir);
    expect(result.status).toBe(0);
    expect(denied(result.stdout)).toBe(true);
  });

  it("applies several -C options in order, each from the folder the last one reached", () => {
    // git -C a -C b means a/b. Run from an unrelated folder, only the joined path reaches the repo.
    const r = repo(true);
    const command = `git -C ${path.dirname(r.dir)} -C ${path.basename(r.dir)} push --no-verify`;
    const result = runHook(bashInput(command, tempDir()));
    expect(result.status).toBe(0);
    expect(denied(result.stdout)).toBe(true);
  });

  it("follows -C to a repo that never ran setup and lets the push through, even from a set-up repo", () => {
    const gated = repo(true);
    const plain = repo(false);
    const result = runHook(bashInput(`git -C ${plain.dir} push --no-verify`, gated.dir));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("denies when any of the chained pushes targets a set-up repo", () => {
    const gated = repo(true);
    const plain = repo(false);
    const command = `git -C ${plain.dir} push --no-verify; git -C ${gated.dir} push --no-verify`;
    const result = runHook(bashInput(command, tempDir()));
    expect(result.status).toBe(0);
    expect(denied(result.stdout)).toBe(true);
  });

  it("follows -C ~/… to the home folder, as the shell would expand it", () => {
    const r = repo(true);
    const home = path.dirname(r.dir); // a stand-in home folder for the hook
    const command = `git -C ~/${path.basename(r.dir)} push --no-verify`;
    const result = spawnSync("node", [SCRIPT], {
      input: bashInput(command, tempDir()),
      encoding: "utf8",
      env: { ...isolatedEnv, HOME: home },
    });
    expect(result.status).toBe(0);
    expect(denied(result.stdout)).toBe(true);
  });

  it("denies when a -C folder is a shell variable or substitution it cannot follow", () => {
    for (const dir of ["$REPO", "${REPO}/sub", "`pwd`"]) {
      const result = runHook(bashInput(`git -C ${dir} push --no-verify`, tempDir()));
      expect(result.status).toBe(0);
      expect(denied(result.stdout)).toBe(true);
    }
  });

  it("denies the waiver everywhere: a set-up repo, a plain repo and a folder that is not a git repo", () => {
    const command = 'node ~/x/current/scripts/waive.mjs "r"';
    for (const dir of [repo(true).dir, repo(false).dir, tempDir()]) {
      const result = runHook(bashInput(command, dir), dir);
      expect(result.status).toBe(0);
      expect(denied(result.stdout)).toBe(true);
    }
  });

  it("still denies when started through a symlink to the scripts folder", () => {
    // A symlinked home or plugin folder: Node resolves the link for import.meta.url but not for process.argv[1].
    const link = path.join(tempDir(), "scripts");
    fs.symlinkSync(import.meta.dirname, link);
    const result = spawnSync("node", [path.join(link, "on-bash.mjs")], {
      input: bashInput('node ./waive.mjs "r"'),
      encoding: "utf8",
      env: isolatedEnv,
    });
    expect(result.status).toBe(0);
    expect(denied(result.stdout)).toBe(true);
  });
});
