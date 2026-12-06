import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { linkCurrent } from "./paths.mjs";

// Tests for the `current` link in the plugin's data folder, and for the SessionStart hook that refreshes it. All
// folders are throwaway ones under the OS temp folder; the "plugin roots" are empty made-up folders.
const here = import.meta.dirname;
const SESSION_START = path.join(here, "on-session-start.mjs");

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-paths-"));
  cleanups.push(() => {
    fs.chmodSync(dir, 0o700); // in case a test made it read-only
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};
// A made-up plugin root: a folder standing in for one installed plugin version.
const fakeRoot = (base: string, name: string) => {
  const root = path.join(base, name);
  fs.mkdirSync(root, { recursive: true });
  return root;
};

describe("linkCurrent", () => {
  it("creates the data folder and a `current` link to the plugin root", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data", "nested");
    expect(linkCurrent(dataDir, root)).toBe("linked");
    const current = path.join(dataDir, "current");
    expect(fs.lstatSync(current).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(current)).toBe(root);
  });

  it("makes the link absolute even when given a relative root", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-rel");
    const dataDir = path.join(base, "data");
    linkCurrent(dataDir, path.relative(process.cwd(), root));
    expect(fs.readlinkSync(path.join(dataDir, "current"))).toBe(root);
  });

  it("replaces a link to an older root", () => {
    const base = tempDir();
    const older = fakeRoot(base, "plugin-1.0.0");
    const newer = fakeRoot(base, "plugin-1.1.0");
    const dataDir = path.join(base, "data");
    linkCurrent(dataDir, older);
    linkCurrent(dataDir, newer);
    expect(fs.readlinkSync(path.join(dataDir, "current"))).toBe(newer);
    expect(fs.readdirSync(dataDir)).toEqual(["current"]);
  });

  it("is idempotent: twice with the same root leaves one link and nothing else", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    linkCurrent(dataDir, root);
    linkCurrent(dataDir, root);
    expect(fs.readdirSync(dataDir)).toEqual(["current"]);
    expect(fs.readlinkSync(path.join(dataDir, "current"))).toBe(root);
  });

  it("replaces a dangling link", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    fs.mkdirSync(dataDir);
    fs.symlinkSync(path.join(base, "gone"), path.join(dataDir, "current"));
    linkCurrent(dataDir, root);
    expect(fs.readlinkSync(path.join(dataDir, "current"))).toBe(root);
    expect(fs.readdirSync(dataDir)).toEqual(["current"]);
  });

  it("leaves no current.tmp-* behind", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    linkCurrent(dataDir, root);
    expect(fs.readdirSync(dataDir).filter((name) => name.startsWith("current.tmp-"))).toEqual([]);
  });

  it("removes its temp link when the rename fails, and rethrows", () => {
    const base = tempDir();
    const older = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    linkCurrent(dataDir, older);
    // A rename failure is hard to cause for real (it would take a race), so make this one call fail.
    const rename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("made-up rename failure");
    });
    try {
      expect(() => linkCurrent(dataDir, fakeRoot(base, "plugin-2.0.0"))).toThrow("made-up rename failure");
    } finally {
      rename.mockRestore();
    }
    expect(fs.readdirSync(dataDir)).toEqual(["current"]);
    expect(fs.readlinkSync(path.join(dataDir, "current"))).toBe(older);
  });

  it("throws and leaves nothing when the data folder is read-only", () => {
    const base = tempDir();
    const older = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    linkCurrent(dataDir, older);
    fs.chmodSync(dataDir, 0o500);
    try {
      expect(() => linkCurrent(dataDir, fakeRoot(base, "plugin-2.0.0"))).toThrow();
    } finally {
      fs.chmodSync(dataDir, 0o700);
    }
    expect(fs.readdirSync(dataDir)).toEqual(["current"]);
    expect(fs.readlinkSync(path.join(dataDir, "current"))).toBe(older);
  });

  it("leaves a real `current` folder and its contents alone", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    const current = path.join(dataDir, "current");
    fs.mkdirSync(current, { recursive: true });
    fs.writeFileSync(path.join(current, "keep.txt"), "made-up content\n");
    expect(linkCurrent(dataDir, root)).toBe("not-a-link");
    expect(fs.lstatSync(current).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(current, "keep.txt"), "utf8")).toBe("made-up content\n");
    expect(fs.readdirSync(dataDir)).toEqual(["current"]);
  });

  it("leaves a plain `current` file alone and says it is not a link", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    fs.mkdirSync(dataDir);
    fs.writeFileSync(path.join(dataDir, "current"), "made-up content\n");
    expect(linkCurrent(dataDir, root)).toBe("not-a-link");
    expect(fs.readFileSync(path.join(dataDir, "current"), "utf8")).toBe("made-up content\n");
  });

  it("throws when the data folder cannot be created", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const locked = path.join(base, "locked");
    fs.mkdirSync(locked, { mode: 0o500 });
    try {
      expect(() => linkCurrent(path.join(locked, "data"), root)).toThrow();
    } finally {
      fs.chmodSync(locked, 0o700);
    }
  });
});

describe("on-session-start.mjs", () => {
  const run = (env: Record<string, string | undefined>, input = "{}") => {
    const clean: Record<string, string> = { PATH: process.env.PATH ?? "" };
    for (const [key, value] of Object.entries(env)) if (value !== undefined) clean[key] = value;
    return spawnSync("node", [SESSION_START], { env: clean, input, encoding: "utf8" });
  };

  it("links `current` to the plugin root and prints nothing", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    const result = run({ CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: dataDir }, '{"source":"startup"}');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
    expect(fs.readlinkSync(path.join(dataDir, "current"))).toBe(root);
  });

  it("does not mind empty or non-JSON stdin", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    for (const [i, input] of ["", "not json at all"].entries()) {
      const dataDir = path.join(base, `data-${i}`);
      const result = run({ CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: dataDir }, input);
      expect(result.status).toBe(0);
      expect(result.stdout + result.stderr).toBe("");
      expect(fs.readlinkSync(path.join(dataDir, "current"))).toBe(root);
    }
  });

  it.each([
    ["root unset", { CLAUDE_PLUGIN_ROOT: undefined }],
    ["root empty", { CLAUDE_PLUGIN_ROOT: "" }],
    ["data unset", { CLAUDE_PLUGIN_DATA: undefined }],
    ["data empty", { CLAUDE_PLUGIN_DATA: "" }],
  ])("with %s, exits 0 silently and creates nothing", (_name, override) => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    const result = run({ CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: dataDir, ...override });
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).toBe("");
    expect(fs.existsSync(dataDir)).toBe(false);
  });

  it("with an unwritable data folder, exits 0 silently", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const locked = path.join(base, "locked");
    fs.mkdirSync(locked, { mode: 0o500 });
    try {
      const result = run({ CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: path.join(locked, "data") });
      expect(result.status).toBe(0);
      expect(result.stdout + result.stderr).toBe("");
    } finally {
      fs.chmodSync(locked, 0o700);
    }
    expect(fs.readdirSync(locked)).toEqual([]);
  });

  it("with a `current` folder it did not make, exits 0 silently and leaves it alone", () => {
    const base = tempDir();
    const root = fakeRoot(base, "plugin-1.0.0");
    const dataDir = path.join(base, "data");
    fs.mkdirSync(path.join(dataDir, "current"), { recursive: true });
    const result = run({ CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: dataDir });
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).toBe("");
    expect(fs.lstatSync(path.join(dataDir, "current")).isDirectory()).toBe(true);
  });
});
