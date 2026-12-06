// Tests for on-bash.mjs, the PreToolUse reminder that stops Claude running the owner's waiver or
// `git push --no-verify`. shouldDeny is tested directly; the script is run with made-up hook input.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { shouldDeny } from "./on-bash.mjs";

const SCRIPT = path.join(import.meta.dirname, "on-bash.mjs");
const runHook = (stdin: string) => spawnSync("node", [SCRIPT], { input: stdin, encoding: "utf8" });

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

  it("prints nothing and exits 0 for an unrelated command", () => {
    const result = runHook(JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push" } }));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("prints a PreToolUse deny decision for git push --no-verify", () => {
    const result = runHook(JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push --no-verify" } }));
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: shouldDeny("git push --no-verify"),
      },
    });
  });

  it("still denies when started through a symlink to the scripts folder", () => {
    // A symlinked home or plugin folder: Node resolves the link for import.meta.url but not for process.argv[1].
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-bash-"));
    try {
      const link = path.join(dir, "scripts");
      fs.symlinkSync(import.meta.dirname, link);
      const input = JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push --no-verify" } });
      const result = spawnSync("node", [path.join(link, "on-bash.mjs")], { input, encoding: "utf8" });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
