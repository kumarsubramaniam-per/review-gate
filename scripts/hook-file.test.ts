import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hookState, hooksDir, MARKER, prePushScript, shellQuote } from "./hook-file.mjs"; // types from hook-file.d.mts
import { makeRepo } from "./test-repo";

// Tests for the pre-push hook's text and for finding the hooks folder. Git repos are throwaway ones under the OS
// temp folder; any git config a test depends on is isolated with GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM, which
// hooksDir's git calls inherit from process.env.

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});
const tempDir = (prefix = "review-gate-hookfile-") => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const repo = () => {
  const r = makeRepo();
  cleanups.push(r.cleanup);
  return r;
};
// Runs `fn` with an empty (or given) global git config and no system config, then restores process.env.
function withGitConfig<T>(globalText: string, fn: () => T): T {
  const file = path.join(tempDir(), "gitconfig");
  fs.writeFileSync(file, globalText);
  const saved = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
  process.env.GIT_CONFIG_GLOBAL = file;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
const real = (p: string) => fs.realpathSync(p);
const commonDir = (dir: string) =>
  path.resolve(dir, execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: dir, encoding: "utf8" }).trim());

describe("shellQuote", () => {
  it("round-trips a path with a space and a single quote through sh", () => {
    const value = "/a b/it's";
    const out = execFileSync("sh", ["-c", `printf %s ${shellQuote(value)}`], { encoding: "utf8" });
    expect(out).toBe(value);
  });

  it("wraps in single quotes and escapes a single quote as '\\''", () => {
    expect(shellQuote("it's")).toBe("'it'\\''s'");
    expect(shellQuote("$HOME `x`")).toBe("'$HOME `x`'");
  });
});

describe("prePushScript", () => {
  it("has the shebang, then the marker as line 2, then the quoted data folder", () => {
    const lines = prePushScript("/data/it's here").split("\n");
    expect(lines[0]).toBe("#!/bin/sh");
    expect(lines[1]).toBe(MARKER);
    expect(MARKER).toBe("# managed by review-gate");
    expect(lines[2]).toBe(`REVIEW_GATE_DATA=${shellQuote("/data/it's here")}`);
  });

  it("checks node and the plugin, then runs check-push.mjs through the `current` link", () => {
    const text = prePushScript("/data");
    expect(text).toContain("command -v node");
    expect(text).toContain('if [ ! -f "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" ]; then');
    expect(text).toContain("export REVIEW_GATE_DATA");
    expect(text.trimEnd().split("\n").at(-1)).toBe('exec node "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" "$@"');
  });

  it("is valid sh", () => {
    const file = path.join(tempDir(), "pre-push");
    fs.writeFileSync(file, prePushScript("/a b/it's"));
    expect(spawnSync("sh", ["-n", file]).status).toBe(0);
  });
});

describe("hookState", () => {
  it("is absent, ours or foreign; any symlink is foreign, since setup only writes plain files", () => {
    const dir = tempDir();
    const file = path.join(dir, "pre-push");
    expect(hookState(file)).toBe("absent");
    fs.writeFileSync(file, prePushScript("/data"));
    expect(hookState(file)).toBe("ours");
    fs.writeFileSync(file, "#!/bin/sh\nexit 0\n");
    expect(hookState(file)).toBe("foreign");
    fs.rmSync(file);
    fs.symlinkSync(path.join(dir, "not-there-yet"), file);
    expect(hookState(file)).toBe("foreign");
    const marked = path.join(dir, "marked");
    fs.writeFileSync(marked, prePushScript("/data"));
    fs.rmSync(file);
    fs.symlinkSync(marked, file);
    expect(hookState(file)).toBe("foreign");
    fs.rmSync(file);
    fs.mkdirSync(file);
    expect(hookState(file)).toBe("foreign");
  });
});

describe("hooksDir", () => {
  it("is the repo's own hooks folder when core.hooksPath is unset", () => {
    const r = repo();
    const result = withGitConfig("", () => hooksDir(r.dir));
    expect(result).toEqual({ ok: true, dir: path.join(commonDir(r.dir), "hooks") });
  });

  it("is the shared hooks folder of the main repo when run in a linked worktree", () => {
    const r = repo();
    const wt = `${r.dir}-wt`;
    cleanups.push(() => fs.rmSync(wt, { recursive: true, force: true }));
    r.run(["worktree", "add", "-q", wt, "-b", "other"]);
    const result = withGitConfig("", () => hooksDir(wt));
    expect(result.ok).toBe(true);
    if (result.ok) expect(real(result.dir)).toBe(real(path.join(r.dir, ".git", "hooks")));
  });

  it("accepts core.hooksPath=.git/hooks (relative to the worktree root, even from a subfolder)", () => {
    const r = repo();
    r.run(["config", "core.hooksPath", ".git/hooks"]);
    fs.mkdirSync(path.join(r.dir, "sub"));
    const result = withGitConfig("", () => hooksDir(path.join(r.dir, "sub")));
    expect(result.ok).toBe(true);
    if (result.ok) expect(real(result.dir)).toBe(real(path.join(r.dir, ".git", "hooks")));
  });

  it("accepts an absolute core.hooksPath inside the git folder, even one that does not exist yet", () => {
    const r = repo();
    const wanted = path.join(r.dir, ".git", "my-hooks");
    r.run(["config", "core.hooksPath", wanted]);
    const result = withGitConfig("", () => hooksDir(r.dir));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.dir.endsWith(path.join(".git", "my-hooks"))).toBe(true);
  });

  it("refuses core.hooksPath=.githooks (inside the worktree, outside the git folder)", () => {
    const r = repo();
    r.run(["config", "core.hooksPath", ".githooks"]);
    const result = withGitConfig("", () => hooksDir(r.dir));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("core.hooksPath");
  });

  it("refuses a look-alike folder next to the git folder (.git-hooks is not inside .git)", () => {
    const r = repo();
    r.run(["config", "core.hooksPath", `${path.join(r.dir, ".git")}-hooks`]);
    expect(withGitConfig("", () => hooksDir(r.dir)).ok).toBe(false);
  });

  it("refuses a global core.hooksPath, including a ~/ one", () => {
    const r = repo();
    const outside = tempDir();
    expect(withGitConfig(`[core]\n\thooksPath = ${outside}\n`, () => hooksDir(r.dir)).ok).toBe(false);
    expect(withGitConfig("[core]\n\thooksPath = ~/.githooks\n", () => hooksDir(r.dir)).ok).toBe(false);
  });

  // Git expands ~user/ only for a user that exists (for any other it stops with "failed to expand user dir"), so the
  // user here is the one running the tests; the name comes from the machine, not from this file.
  it("refuses a core.hooksPath of the form ~user/, which it cannot check", () => {
    const r = repo();
    for (const value of [`~${os.userInfo().username}/hooks`, `~${os.userInfo().username}`]) {
      r.run(["config", "core.hooksPath", value]);
      expect(withGitConfig("", () => hooksDir(r.dir))).toEqual({
        ok: false,
        error: "core.hooksPath uses ~user/, which setup cannot check; set it to an absolute path or unset it",
      });
    }
  });

  it("refuses when core.hooksPath names a user that does not exist (git itself cannot run)", () => {
    const r = repo();
    r.run(["config", "core.hooksPath", "~no-such-user-review-gate/hooks"]);
    expect(withGitConfig("", () => hooksDir(r.dir)).ok).toBe(false);
  });

  it("refuses outside a git repo", () => {
    expect(withGitConfig("", () => hooksDir(tempDir())).ok).toBe(false);
  });
});
