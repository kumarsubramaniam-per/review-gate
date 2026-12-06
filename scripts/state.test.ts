import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendLog,
  defaultBranch,
  pruneStartNotes,
  readJson,
  RECORD_FORMAT,
  snapshot,
  stateDir,
  tempName,
  worktreeRoot,
  writeJson,
} from "./state.mjs"; // types from state.d.mts
import { makeBareRemote, makeRepo } from "./test-repo";

// Tests for the review gate's git and file helpers, against throwaway repos in the OS temp folder.
const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});
const repo = () => {
  const r = makeRepo();
  cleanups.push(r.cleanup);
  return r;
};
const realpath = (p: string) => fs.realpathSync(p);

describe("snapshot", () => {
  it("reports HEAD, the branch and a clean tree", () => {
    const r = repo();
    expect(snapshot(r.dir)).toEqual({ head: r.run(["rev-parse", "HEAD"]), branch: "feature", clean: true });
  });

  it("counts an untracked file as a dirty tree", () => {
    const r = repo();
    fs.writeFileSync(path.join(r.dir, "new.txt"), "x");
    expect(snapshot(r.dir).clean).toBe(false);
  });

  it("still counts an untracked file when the repo's config hides untracked files from git status", () => {
    const r = repo();
    r.run(["config", "status.showUntrackedFiles", "no"]); // repo config wins over any global setting
    fs.writeFileSync(path.join(r.dir, "new.txt"), "x");
    expect(snapshot(r.dir).clean).toBe(false);
  });

  it("is unchanged for a plain repo when the config ignores submodules", () => {
    const r = repo();
    r.run(["config", "diff.ignoreSubmodules", "all"]);
    expect(snapshot(r.dir).clean).toBe(true);
    fs.writeFileSync(path.join(r.dir, "file-1.txt"), "changed\n");
    expect(snapshot(r.dir).clean).toBe(false);
  });

  it("reports a detached HEAD as a null branch", () => {
    const r = repo();
    r.run(["checkout", "-q", "--detach"]);
    expect(snapshot(r.dir).branch).toBeNull();
  });

  it("reports a branch with a slash in its name in full", () => {
    const r = repo();
    r.run(["branch", "-m", "feature", "feature/add-search"]); // rename: "feature" would block a new "feature/..." ref
    expect(snapshot(r.dir).branch).toBe("feature/add-search");
  });

  it("reports the plain branch name when a tag has the same name (git would print heads/main)", () => {
    const r = repo();
    // Isolate git from the machine's own config for this test.
    const saved = { g: process.env.GIT_CONFIG_GLOBAL, n: process.env.GIT_CONFIG_NOSYSTEM };
    const emptyConfig = path.join(r.dir, ".git", "empty-global-config");
    fs.writeFileSync(emptyConfig, "");
    process.env.GIT_CONFIG_GLOBAL = emptyConfig;
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    try {
      r.run(["branch", "-m", "main"]);
      r.run(["tag", "main"]);
      expect(snapshot(r.dir).branch).toBe("main");
    } finally {
      if (saved.g === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = saved.g;
      if (saved.n === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
      else process.env.GIT_CONFIG_NOSYSTEM = saved.n;
    }
  });

  it("does not rewrite git's index, so it never takes the index lock", () => {
    const r = repo();
    const index = path.join(r.dir, ".git", "index");
    const past = new Date(Date.now() - 3600 * 1000);
    fs.utimesSync(index, past, past);
    const tracked = path.join(r.dir, "file-1.txt");
    fs.utimesSync(tracked, new Date(), new Date()); // stat change only: plain `git status` would refresh the index
    snapshot(r.dir);
    expect(fs.statSync(index).mtimeMs).toBeLessThan(Date.now() - 60 * 1000); // still the old time: not rewritten
  });
});

describe("stateDir on a git without --path-format", () => {
  it("still finds the state folder", () => {
    const r = repo();
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-bin-"));
    cleanups.push(() => fs.rmSync(bin, { recursive: true, force: true }));
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    fs.writeFileSync(
      path.join(bin, "git"),
      `#!/bin/sh\ncase "$*" in *--path-format*) echo "unknown option" >&2; exit 129;; esac\nexec "${realGit}" "$@"\n`,
      { mode: 0o755 },
    );
    const savedPath = process.env.PATH;
    process.env.PATH = `${bin}:${savedPath}`;
    try {
      expect(realpath(path.dirname(stateDir(r.dir)))).toBe(realpath(path.join(r.dir, ".git")));
    } finally {
      process.env.PATH = savedPath;
    }
  });
});

describe("defaultBranch", () => {
  it("is null when git does not know origin's HEAD (no guess)", () => {
    expect(defaultBranch(repo().dir)).toBeNull();
  });

  it("reads origin's HEAD when it is set", () => {
    const r = repo();
    const remote = makeBareRemote();
    cleanups.push(remote.cleanup);
    r.run(["remote", "add", "origin", remote.dir]);
    r.run(["push", "-q", "origin", "feature"]);
    r.run(["remote", "set-head", "origin", "feature"]);
    expect(defaultBranch(r.dir)).toBe("feature");
  });

  // Isolated from the owner's git config, as git's name shortening can depend on settings.
  const isolated = () => {
    const saved = { g: process.env.GIT_CONFIG_GLOBAL, n: process.env.GIT_CONFIG_NOSYSTEM };
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-gitconfig-")), "gitconfig");
    fs.writeFileSync(file, "");
    process.env.GIT_CONFIG_GLOBAL = file;
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    cleanups.push(() => {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
      for (const [k, v] of [["GIT_CONFIG_GLOBAL", saved.g], ["GIT_CONFIG_NOSYSTEM", saved.n]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
  };

  it("still reads main when a local branch is literally named origin/main", () => {
    isolated();
    const r = repo();
    r.run(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    r.run(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
    r.run(["branch", "origin/main"]);
    expect(defaultBranch(r.dir)).toBe("main");
  });

  it("is null when origin's HEAD points outside refs/remotes/origin/", () => {
    isolated();
    const r = repo();
    r.run(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/heads/feature"]);
    expect(defaultBranch(r.dir)).toBeNull();
  });
});

describe("stateDir", () => {
  it("is review-gate inside the repo's .git", () => {
    const r = repo();
    expect(realpath(path.dirname(stateDir(r.dir)))).toBe(realpath(path.join(r.dir, ".git")));
    expect(path.basename(stateDir(r.dir))).toBe("review-gate");
  });

  it("is the main repo's folder when called from a worktree", () => {
    const r = repo();
    const wt = `${r.dir}-wt`;
    cleanups.push(() => fs.rmSync(wt, { recursive: true, force: true }));
    r.run(["worktree", "add", "-q", wt, "-b", "other"]);
    expect(realpath(path.dirname(stateDir(wt)))).toBe(realpath(path.join(r.dir, ".git")));
  });
});

describe("readJson and writeJson", () => {
  it("round-trips a value into a folder that does not exist yet", () => {
    const file = path.join(repo().dir, "a", "b", "x.json");
    writeJson(file, { kind: "review", n: 1 });
    expect(readJson(file)).toEqual({ kind: "review", n: 1 });
  });

  it("returns null for a missing file", () => {
    expect(readJson(path.join(repo().dir, "missing.json"))).toBeNull();
  });

  it("returns null for an unparsable file", () => {
    const file = path.join(repo().dir, "bad.json");
    fs.writeFileSync(file, "{bad");
    expect(readJson(file)).toBeNull();
  });
});

describe("writeJson from two processes at once", () => {
  // Runs a writer in its own node process: it writes the same file many times in a row.
  const writer = (file: string, name: string) =>
    new Promise<number | null>((resolve) => {
      const stateUrl = new URL("./state.mjs", import.meta.url).href;
      const code = `import { writeJson } from ${JSON.stringify(stateUrl)};
        for (let i = 0; i < 300; i++) writeJson(${JSON.stringify(file)}, { writer: ${JSON.stringify(name)}, i, pad: "x".repeat(4000) });`;
      const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: "ignore" });
      child.on("close", (status) => resolve(status));
    });

  it("leaves valid JSON and no temp file behind", async () => {
    const dir = path.join(repo().dir, "records");
    const file = path.join(dir, "same.json");
    const statuses = await Promise.all([writer(file, "a"), writer(file, "b")]);
    expect(statuses).toEqual([0, 0]);
    expect(readJson(file)).toMatchObject({ i: 299 });
    expect(fs.readdirSync(dir).filter((name) => name.includes(".tmp"))).toEqual([]);
  }, 30_000);
});

describe("tempName", () => {
  it("is in the same folder as the file, names this process, and differs on each call", () => {
    const file = path.join(os.tmpdir(), "some-folder", "record.json");
    const first = tempName(file);
    const second = tempName(file);
    expect(path.dirname(first)).toBe(path.dirname(file)); // same folder, so the rename stays atomic
    expect(first).toContain(String(process.pid));
    expect(first).toContain(".tmp");
    expect(first).not.toBe(second);
  });
});

describe("worktreeRoot", () => {
  it("is the top folder of the worktree, also from a subfolder", () => {
    const r = repo();
    const sub = path.join(r.dir, "a", "b");
    fs.mkdirSync(sub, { recursive: true });
    expect(realpath(worktreeRoot(sub))).toBe(realpath(r.dir));
  });

  it("is the linked worktree's own folder, not the main repo's", () => {
    const r = repo();
    const wt = `${r.dir}-wt`;
    cleanups.push(() => fs.rmSync(wt, { recursive: true, force: true }));
    r.run(["worktree", "add", "-q", wt, "-b", "other"]);
    expect(realpath(worktreeRoot(wt))).toBe(realpath(wt));
  });
});

describe("RECORD_FORMAT", () => {
  it("is 1", () => {
    expect(RECORD_FORMAT).toBe(1);
  });
});

describe("appendLog", () => {
  it("appends one parseable line per event, each with a time", () => {
    const dir = path.join(repo().dir, "state");
    appendLog(dir, { event: "a" });
    appendLog(dir, { event: "b" });
    const lines = fs.readFileSync(path.join(dir, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.event)).toEqual(["a", "b"]);
    for (const line of lines) expect(Number.isNaN(Date.parse(line.time))).toBe(false);
  });
});

describe("pruneStartNotes", () => {
  it("removes notes older than the limit and keeps fresh ones", () => {
    const dir = path.join(repo().dir, "state");
    const old = path.join(dir, "starts", "old.json");
    const fresh = path.join(dir, "starts", "fresh.json");
    writeJson(old, {});
    writeJson(fresh, {});
    const now = Date.now();
    const eightDaysAgo = (now - 8 * 24 * 3600 * 1000) / 1000;
    fs.utimesSync(old, eightDaysAgo, eightDaysAgo);
    pruneStartNotes(dir, 7 * 24 * 3600 * 1000, now);
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
  });

  it("does nothing when there is no starts folder", () => {
    expect(() => pruneStartNotes(path.join(repo().dir, "none"), 1000, Date.now())).not.toThrow();
  });
});
