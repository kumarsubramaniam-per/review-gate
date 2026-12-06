import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { MARKER } from "./hook-file.mjs";
import { waiverCommand } from "./push.mjs";
import { RECORD_FORMAT, stateDir, writeJson } from "./state.mjs";
import { makeBareRemote, makeRepo } from "./test-repo";

// Tests for setup.mjs and remove.mjs, and end to end for the pre-push hook they write (the real hook text, not the
// stand-in from test-repo.ts). Repos, bare remotes and data folders are throwaway ones under the OS temp folder; the
// plugin root that setup links `current` to is this repo. Every git and node run gets an empty global git config and
// no system config, so a core.hooksPath on the test machine cannot change the outcome.

const here = import.meta.dirname;
const SETUP = path.join(here, "setup.mjs");
const REMOVE = path.join(here, "remove.mjs");
const PLUGIN_ROOT = path.resolve(here, "..");
const NODE_NOT_FOUND = "review gate: node not found on PATH; push refused (run git from a shell where node works)";
const PLUGIN_NOT_FOUND =
  "review gate: review-gate plugin not found; install it, start a Claude Code session, or run /review-gate:remove";

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});
const tempDir = (prefix = "review-gate-setup-") => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// One empty global git config for the whole file.
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-gitconfig-"));
const emptyGitConfig = path.join(configDir, "gitconfig");
fs.writeFileSync(emptyGitConfig, "");
afterAll(() => fs.rmSync(configDir, { recursive: true, force: true }));

const isolatedEnv = (extra: NodeJS.ProcessEnv = {}) => ({
  ...process.env,
  CLAUDECODE: "",
  GIT_CONFIG_GLOBAL: emptyGitConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  ...extra,
});
const runScript = (script: string, cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env: isolatedEnv(env) });
const setup = (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) => runScript(SETUP, cwd, args, env);
const remove = (cwd: string, args: string[] = []) => runScript(REMOVE, cwd, args);

const repo = () => {
  const r = makeRepo();
  cleanups.push(r.cleanup);
  return r;
};
const hookFile = (dir: string) => path.join(dir, ".git", "hooks", "pre-push");

describe("setup.mjs", () => {
  it("writes an executable pre-push with the marker, links `current`, prints the settings and the waiver", () => {
    const r = repo();
    const data = tempDir();
    const result = setup(r.dir, ["--data-dir", data]);
    expect(result.status).toBe(0);
    const file = hookFile(r.dir);
    expect(fs.statSync(file).mode & 0o777).toBe(0o755);
    expect(fs.readFileSync(file, "utf8").split("\n")[1]).toBe(MARKER);
    expect(fs.realpathSync(path.join(data, "current"))).toBe(fs.realpathSync(PLUGIN_ROOT));
    expect(result.stdout).toContain(file.split(path.sep).slice(-3).join(path.sep)); // .git/hooks/pre-push
    expect(result.stdout).toContain("minEffort");
    expect(result.stdout).toContain("medium");
    expect(result.stdout).toContain("gateEveryone");
    expect(result.stdout).toContain(`Waiver (owner only): ${waiverCommand(data)}`);
  });

  it("can run twice, rewriting its own hook with the new data folder", () => {
    const r = repo();
    expect(setup(r.dir, ["--data-dir", tempDir()]).status).toBe(0);
    const second = tempDir();
    expect(setup(r.dir, ["--data-dir", second]).status).toBe(0);
    expect(fs.readFileSync(hookFile(r.dir), "utf8")).toContain(second);
  });

  it("refuses without --data-dir, with an empty one, or with an unknown argument", () => {
    const r = repo();
    for (const args of [[], ["--data-dir"], ["--data-dir", ""], ["--data-dir", tempDir(), "--extra"]]) {
      const result = setup(r.dir, args);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/^review gate: [^\n]+\n$/);
    }
    expect(fs.existsSync(hookFile(r.dir))).toBe(false);
  });

  it("refuses in one line when the data folder's `current` is not a link, and leaves it alone", () => {
    const r = repo();
    const data = tempDir();
    fs.mkdirSync(path.join(data, "current"));
    const result = setup(r.dir, ["--data-dir", data]);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(
      `review gate: ${path.join(data, "current")} is not a link the plugin made; ` +
        "move it away and run /review-gate:setup again\n",
    );
    expect(fs.lstatSync(path.join(data, "current")).isDirectory()).toBe(true);
  });

  it("refuses outside a git repo", () => {
    const result = setup(tempDir(), ["--data-dir", tempDir()]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^review gate: [^\n]+\n$/);
  });

  it("refuses a pre-push it did not write, leaves it untouched and explains how to chain by hand", () => {
    const r = repo();
    const data = tempDir();
    const file = hookFile(r.dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "#!/bin/sh\necho someone else's hook\n");
    const result = setup(r.dir, ["--data-dir", data]);
    expect(result.status).toBe(1);
    expect(result.stderr.split("\n")[0]).toMatch(/^review gate: /);
    expect(result.stderr).toContain("REVIEW_GATE_DATA=");
    expect(result.stderr).toContain("export REVIEW_GATE_DATA");
    expect(result.stderr).toContain('exec node "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" "$@"');
    expect(fs.readFileSync(file, "utf8")).toBe("#!/bin/sh\necho someone else's hook\n");
  });

  it("refuses a pre-push symlink, dangling or pointing at a marked hook, and leaves the link as it was", () => {
    const r = repo();
    const file = hookFile(r.dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const missing = path.join(tempDir(), "not-there-yet");
    fs.symlinkSync(missing, file);
    expect(setup(r.dir, ["--data-dir", tempDir()]).status).toBe(1);
    expect(fs.readlinkSync(file)).toBe(missing);

    const marked = path.join(tempDir(), "pre-push");
    fs.writeFileSync(marked, `#!/bin/sh\n${MARKER}\n`);
    fs.rmSync(file);
    fs.symlinkSync(marked, file);
    const result = setup(r.dir, ["--data-dir", tempDir()]);
    expect(result.status).toBe(1);
    expect(result.stderr.split("\n")[0]).toMatch(/^review gate: /);
    expect(fs.readlinkSync(file)).toBe(marked);
    expect(fs.readFileSync(marked, "utf8")).toBe(`#!/bin/sh\n${MARKER}\n`);
  });

  it("refuses core.hooksPath=.githooks and writes nothing", () => {
    const r = repo();
    r.run(["config", "core.hooksPath", ".githooks"]);
    const result = setup(r.dir, ["--data-dir", tempDir()]);
    expect(result.status).toBe(1);
    expect(result.stderr.split("\n")[0]).toMatch(/^review gate: .*core\.hooksPath/);
    expect(result.stderr).toContain('exec node "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" "$@"');
    expect(fs.existsSync(path.join(r.dir, ".githooks"))).toBe(false);
  });

  it("refuses in one line, without the chain-by-hand lines, when git's settings cannot be read", () => {
    // A stand-in git that fails `git config` and passes everything else on to the real git.
    const r = repo();
    const bin = tempDir();
    const realGit = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\n[ "$1" = config ] && exit 5\nexec "${realGit}" "$@"\n`);
    fs.chmodSync(path.join(bin, "git"), 0o755);
    const result = setup(r.dir, ["--data-dir", tempDir()], { PATH: `${bin}:${process.env.PATH}` });
    expect(result.status).toBe(1);
    expect(result.stderr).toBe("review gate: could not read git's core.hooksPath setting\n");
    expect(fs.existsSync(hookFile(r.dir))).toBe(false);
  });

  it("says so in one line when the hook is written but the plugin cannot be linked", () => {
    // The data folder's parent is a file, so the folder cannot be made and `current` cannot be linked.
    const r = repo();
    const blocker = path.join(tempDir(), "a-file");
    fs.writeFileSync(blocker, "");
    const result = setup(r.dir, ["--data-dir", path.join(blocker, "data")]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(
      new RegExp(
        `^review gate: installed the pre-push hook at [^\\n]*pre-push, but could not link the plugin \\(ENOTDIR[^\\n]*\\); ` +
          "start a Claude Code session or re-run /review-gate:setup\\n$",
      ),
    );
    expect(fs.readFileSync(hookFile(r.dir), "utf8")).toContain(MARKER);
  });

  it("accepts core.hooksPath=.git/hooks and its absolute form, writing there", () => {
    const r = repo();
    r.run(["config", "core.hooksPath", ".git/hooks"]);
    expect(setup(r.dir, ["--data-dir", tempDir()]).status).toBe(0);
    expect(fs.readFileSync(hookFile(r.dir), "utf8")).toContain(MARKER);

    const other = repo();
    const custom = path.join(other.dir, ".git", "custom-hooks");
    other.run(["config", "core.hooksPath", custom]);
    expect(setup(other.dir, ["--data-dir", tempDir()]).status).toBe(0);
    expect(fs.readFileSync(path.join(custom, "pre-push"), "utf8")).toContain(MARKER);
  });

  it("refuses a global core.hooksPath", () => {
    const r = repo();
    const globalConfig = path.join(tempDir(), "gitconfig");
    fs.writeFileSync(globalConfig, `[core]\n\thooksPath = ${tempDir()}\n`);
    const result = setup(r.dir, ["--data-dir", tempDir()], { GIT_CONFIG_GLOBAL: globalConfig });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("core.hooksPath");
    expect(fs.existsSync(hookFile(r.dir))).toBe(false);
  });

  it("in a linked worktree, writes into the main repo's shared hooks folder", () => {
    const r = repo();
    const wt = `${r.dir}-wt`;
    cleanups.push(() => fs.rmSync(wt, { recursive: true, force: true }));
    r.run(["worktree", "add", "-q", wt, "-b", "other"]);
    expect(setup(wt, ["--data-dir", tempDir()]).status).toBe(0);
    expect(fs.readFileSync(hookFile(r.dir), "utf8")).toContain(MARKER);
  });

  it("still installs with an invalid settings file, and prints the settings error", () => {
    const r = repo();
    fs.mkdirSync(path.join(r.dir, ".claude"));
    fs.writeFileSync(path.join(r.dir, ".claude", "review-gate.json"), '{"minEffort":"huge"}');
    const result = setup(r.dir, ["--data-dir", tempDir()]);
    expect(result.status).toBe(0);
    expect(fs.existsSync(hookFile(r.dir))).toBe(true);
    expect(result.stdout).toContain('"minEffort" must be one of');
    expect(result.stdout).toContain("; fix or remove .claude/review-gate.json");
  });
});

describe("the written pre-push hook, end to end", () => {
  function pushable(dataDir = tempDir()) {
    const r = repo();
    const remote = makeBareRemote();
    cleanups.push(remote.cleanup);
    r.run(["remote", "add", "origin", remote.dir]);
    const result = setup(r.dir, ["--data-dir", dataDir]);
    expect(result.status).toBe(0);
    return Object.assign(r, { data: dataDir });
  }
  const push = (dir: string) =>
    spawnSync("git", ["push", "-q", "origin", "feature"], { cwd: dir, encoding: "utf8", env: isolatedEnv() });
  const record = (dir: string) => {
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    // A record as on-agent-stop.mjs writes it: a medium-effort review with no findings.
    const counts = { important: 0, pre_existing: 0, nit: 0 };
    const record = { format: RECORD_FORMAT, kind: "review", commit, effort: "medium", counts };
    writeJson(path.join(stateDir(dir), "passed", `${commit}.json`), record);
  };
  // Runs the hook file itself with sh, as git would, with no refs on stdin.
  const runHook = (dir: string, env: NodeJS.ProcessEnv = {}) =>
    spawnSync("/bin/sh", [hookFile(dir), "origin", "unused-url"], {
      cwd: dir,
      encoding: "utf8",
      input: "",
      env: isolatedEnv(env),
    });

  it("refuses a push without a pass record and allows it with one", () => {
    const r = pushable();
    const refused = push(r.dir);
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain("review gate: push refused.");
    expect(refused.stderr).toContain(waiverCommand(r.data));
    record(r.dir);
    expect(push(r.dir).status).toBe(0);
  });

  it("works when the data folder path has a space and a single quote", () => {
    const data = path.join(tempDir(), "it's a data folder");
    const r = pushable(data);
    const refused = push(r.dir);
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain(waiverCommand(data));
    record(r.dir);
    expect(push(r.dir).status).toBe(0);
  });

  it("says the plugin is not found when `current` is missing", () => {
    const r = pushable();
    fs.rmSync(path.join(r.data, "current"));
    const result = runHook(r.dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`${PLUGIN_NOT_FOUND}\n`);
    expect(push(r.dir).status).not.toBe(0);
  });

  it("says the plugin is not found when `current` is a dangling link", () => {
    const r = pushable();
    const current = path.join(r.data, "current");
    fs.rmSync(current);
    fs.symlinkSync(path.join(r.data, "gone"), current);
    const result = runHook(r.dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`${PLUGIN_NOT_FOUND}\n`);
  });

  it("says node is not found when PATH has no node (only git)", () => {
    const r = pushable();
    const bin = tempDir();
    const gitPath = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    fs.symlinkSync(gitPath, path.join(bin, "git"));
    const result = runHook(r.dir, { PATH: bin });
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`${NODE_NOT_FOUND}\n`);
  });
});

describe("remove.mjs", () => {
  const installed = () => {
    const r = repo();
    expect(setup(r.dir, ["--data-dir", tempDir()]).status).toBe(0);
    fs.mkdirSync(path.join(stateDir(r.dir), "passed"), { recursive: true });
    return r;
  };

  it("deletes its own hook, keeps the gate's records, and lists the next steps", () => {
    const r = installed();
    const result = remove(r.dir);
    expect(result.status).toBe(0);
    expect(fs.existsSync(hookFile(r.dir))).toBe(false);
    expect(fs.existsSync(stateDir(r.dir))).toBe(true);
    const lines = result.stdout.trim().split("\n");
    const uninstall = lines.findIndex((l) => l.includes("/plugin uninstall review-gate@kumarsubramaniam-per"));
    const marketplace = lines.findIndex((l) => l.includes("/plugin marketplace remove kumarsubramaniam-per"));
    const data = lines.findIndex((l) => l.includes("the plugin's data folder under ~/.claude/plugins/data/"));
    expect(uninstall).toBeGreaterThan(-1);
    expect(marketplace).toBeGreaterThan(uninstall);
    expect(data).toBeGreaterThan(marketplace);
  });

  it("with --data-dir, names that folder in the last step", () => {
    const r = installed();
    const data = path.join(tempDir(), "made-up-data");
    const result = remove(r.dir, ["--data-dir", data]);
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split("\n").at(-1)).toContain(data);
    expect(result.stdout).not.toContain("~/.claude/plugins/data/");
  });

  it("with --purge, also deletes the gate's records folder", () => {
    const r = installed();
    for (const args of [["--purge"], ["--purge", "--data-dir", tempDir()], ["--data-dir", tempDir(), "--purge"]]) {
      expect(setup(r.dir, ["--data-dir", tempDir()]).status).toBe(0);
      fs.mkdirSync(path.join(stateDir(r.dir), "passed"), { recursive: true });
      const result = remove(r.dir, args);
      expect(result.status).toBe(0);
      // remove.mjs sees its folder's real path (macOS's /var is /private/var).
      expect(result.stdout).toContain(`deleted the gate's records at ${stateDir(fs.realpathSync(r.dir))}`);
      expect(fs.existsSync(hookFile(r.dir))).toBe(false);
      expect(fs.existsSync(stateDir(r.dir))).toBe(false);
      expect(fs.existsSync(path.join(r.dir, ".git"))).toBe(true);
    }
  });

  it("with --purge and no records folder, says there were no records", () => {
    const r = repo();
    const result = remove(r.dir, ["--purge"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`no records at ${stateDir(fs.realpathSync(r.dir))}`);
    expect(result.stdout).not.toContain("deleted the gate's records");
  });

  it("refuses a pre-push it did not write and leaves it untouched", () => {
    const r = repo();
    const file = hookFile(r.dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "#!/bin/sh\nexit 0\n");
    const result = remove(r.dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^review gate: [^\n]+\n$/);
    expect(fs.readFileSync(file, "utf8")).toBe("#!/bin/sh\nexit 0\n");
  });

  it("refuses a pre-push symlink, dangling or pointing at a marked hook, and leaves the link", () => {
    const r = repo();
    const file = hookFile(r.dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const missing = path.join(tempDir(), "not-there-yet");
    fs.symlinkSync(missing, file);
    const dangling = remove(r.dir);
    expect(dangling.status).toBe(1);
    expect(dangling.stderr).toMatch(/^review gate: [^\n]+\n$/);
    expect(fs.readlinkSync(file)).toBe(missing);

    const marked = path.join(tempDir(), "pre-push");
    fs.writeFileSync(marked, `#!/bin/sh\n${MARKER}\n`);
    fs.rmSync(file);
    fs.symlinkSync(marked, file);
    expect(remove(r.dir).status).toBe(1);
    expect(fs.readlinkSync(file)).toBe(marked);
    expect(fs.existsSync(marked)).toBe(true);
  });

  it("says so when there is no hook, and succeeds", () => {
    const r = repo();
    const result = remove(r.dir);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("no pre-push hook");
  });

  // The skill passes "${CLAUDE_PLUGIN_DATA}", which is empty when Claude Code does not set it.
  it("treats an empty --data-dir as not given, removing the hook and naming the default data folder", () => {
    for (const args of [["--data-dir", ""], ["--data-dir", "", "--purge"]]) {
      const r = installed();
      const result = remove(r.dir, args);
      expect(result.status).toBe(0);
      expect(fs.existsSync(hookFile(r.dir))).toBe(false);
      const lastStep = result.stdout.trim().split("\n").at(-1);
      expect(lastStep).toContain("the plugin's data folder under ~/.claude/plugins/data/");
    }
  });

  it("refuses an unknown argument and outside a git repo", () => {
    const r = installed();
    for (const args of [
      ["--everything"],
      ["--data-dir"],
      ["--purge", "--purge"],
      ["--data-dir", "", "--data-dir", tempDir()],
      ["--data-dir", tempDir(), "--data-dir", tempDir()],
    ]) {
      const result = remove(r.dir, args);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/^review gate: usage: [^\n]+\n$/);
    }
    expect(fs.existsSync(hookFile(r.dir))).toBe(true);
    expect(remove(tempDir()).status).toBe(1);
  });
});
