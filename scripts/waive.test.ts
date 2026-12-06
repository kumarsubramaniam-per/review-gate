import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { waiverCommand } from "./push.mjs";
import { RECORD_FORMAT, stateDir, writeJson } from "./state.mjs";
import { installTestHook, makeBareRemote, makeRepo } from "./test-repo";

// Tests for the owner's waiver script, run for real against throwaway repos.
const WAIVE = path.join(import.meta.dirname, "waive.mjs");
const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});
const repo = () => {
  const r = makeRepo();
  cleanups.push(r.cleanup);
  return r;
};
const tempDir = (prefix: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// REVIEW_GATE_DATA is cleared so the messages do not depend on the shell the tests run in.
const waive = (cwd: string, args: string[], script = WAIVE, env: NodeJS.ProcessEnv = {}) =>
  spawnSync("node", [script, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, REVIEW_GATE_DATA: "", ...env },
  });
const recordPath = (dir: string, commit: string) => path.join(stateDir(dir), "passed", `${commit}.json`);
// A review record as on-agent-stop.mjs writes it: a medium-effort review with no findings.
const reviewRecord = (commit: string, extra: Record<string, unknown> = {}) => ({
  format: RECORD_FORMAT,
  kind: "review",
  commit,
  effort: "medium",
  counts: { important: 0, pre_existing: 0, nit: 0 },
  ...extra,
});
const readLogLines = (dir: string) =>
  fs
    .readFileSync(path.join(stateDir(dir), "log.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

describe("waive.mjs", () => {
  it("refuses without a reason", () => {
    const r = repo();
    const result = waive(r.dir, ["  "]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("give a reason");
    expect(fs.existsSync(recordPath(r.dir, r.run(["rev-parse", "HEAD"])))).toBe(false);
  });

  it("refuses on a dirty tree", () => {
    const r = repo();
    fs.writeFileSync(path.join(r.dir, "stray.txt"), "x");
    const result = waive(r.dir, ["sample reason"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("commit or stash your changes first");
    expect(fs.existsSync(recordPath(r.dir, r.run(["rev-parse", "HEAD"])))).toBe(false);
  });

  it("waives HEAD with the reason, logs it and says so", () => {
    const r = repo();
    const head = r.run(["rev-parse", "HEAD"]);
    const result = waive(r.dir, ["sample", "reason"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`review gate: waived ${head.slice(0, 7)} on feature`);
    expect(JSON.parse(fs.readFileSync(recordPath(r.dir, head), "utf8"))).toMatchObject({
      kind: "waiver",
      commit: head,
      branch: "feature",
      reason: "sample reason",
    });
    const lines = readLogLines(r.dir);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ event: "waiver", commit: head, reason: "sample reason" });
  });

  it("leaves an existing review record alone", () => {
    const r = repo();
    const head = r.run(["rev-parse", "HEAD"]);
    writeJson(recordPath(r.dir, head), reviewRecord(head));
    const before = fs.readFileSync(recordPath(r.dir, head), "utf8");
    const result = waive(r.dir, ["sample reason"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("already has a pass record (review)");
    expect(fs.readFileSync(recordPath(r.dir, head), "utf8")).toBe(before);
  });

  it("replaces a review record that the project's current settings no longer accept", () => {
    const r = repo();
    fs.mkdirSync(path.join(r.dir, ".claude"));
    fs.writeFileSync(path.join(r.dir, ".claude", "review-gate.json"), '{"minEffort": "high"}');
    const head = r.commit("settings"); // also commits the settings file, so the tree stays clean
    writeJson(recordPath(r.dir, head), reviewRecord(head));
    const result = waive(r.dir, ["sample reason"]);
    expect(result.status).toBe(0);
    const record = JSON.parse(fs.readFileSync(recordPath(r.dir, head), "utf8"));
    expect(record).toMatchObject({ kind: "waiver", commit: head });
  });

  it.each([
    ["a review record without counts", (head: string) => reviewRecord(head, { counts: undefined })],
    ["an unknown kind", (head: string) => ({ format: RECORD_FORMAT, kind: "other", commit: head })],
    ["another commit", () => ({ format: RECORD_FORMAT, kind: "review", commit: "0".repeat(40) })],
    ["a non-object", () => []],
  ])("replaces an existing record with %s, which the push check would not accept", (_name, make) => {
    const r = repo();
    const head = r.run(["rev-parse", "HEAD"]);
    writeJson(recordPath(r.dir, head), make(head));
    const result = waive(r.dir, ["sample reason"]);
    expect(result.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(recordPath(r.dir, head), "utf8"))).toMatchObject({ kind: "waiver", commit: head });
  });

  it("refuses with a one-line message outside a git repo", () => {
    const dir = tempDir("review-gate-nogit-");
    const result = waive(dir, ["sample reason"]);
    expect(result.status).toBe(1);
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
    expect(result.stderr).toMatch(/^review gate: /);
  });

  it("refuses with a one-line message when the record cannot be written", () => {
    const r = repo();
    fs.mkdirSync(stateDir(r.dir), { recursive: true });
    fs.writeFileSync(path.join(stateDir(r.dir), "passed"), "not a folder");
    const result = waive(r.dir, ["sample reason"]);
    expect(result.status).toBe(1);
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
    expect(result.stderr).toMatch(/^review gate: /);
  });

  it("waives from a worktree into the main repo's records, and the push then goes through", () => {
    const r = repo();
    const remote = makeBareRemote();
    cleanups.push(remote.cleanup);
    const wt = `${r.dir}-wt`;
    cleanups.push(() => fs.rmSync(wt, { recursive: true, force: true }));
    r.run(["worktree", "add", "-q", wt, "-b", "other"]);
    r.run(["remote", "add", "origin", remote.dir]);
    installTestHook(r.dir, tempDir("review-gate-data-"));
    const head = r.run(["rev-parse", "HEAD"]);
    expect(waive(wt, ["sample reason"]).status).toBe(0);
    expect(fs.existsSync(path.join(r.dir, ".git", "review-gate", "passed", `${head}.json`))).toBe(true);
    const pushed = spawnSync("git", ["push", "-q", "origin", "other"], { cwd: wt, encoding: "utf8" });
    expect(pushed.status).toBe(0);
  });

  it("writes the waiver in the current record format", () => {
    const r = repo();
    const head = r.run(["rev-parse", "HEAD"]);
    expect(waive(r.dir, ["sample reason"]).status).toBe(0);
    expect(JSON.parse(fs.readFileSync(recordPath(r.dir, head), "utf8")).format).toBe(RECORD_FORMAT);
  });

  it.each([
    ["no format", (head: string) => ({ kind: "review", commit: head })],
    ["another format", (head: string) => ({ format: 2, kind: "review", commit: head })],
  ])("replaces an existing record with %s", (_name, make) => {
    const r = repo();
    const head = r.run(["rev-parse", "HEAD"]);
    writeJson(recordPath(r.dir, head), make(head));
    expect(waive(r.dir, ["sample reason"]).status).toBe(0);
    expect(JSON.parse(fs.readFileSync(recordPath(r.dir, head), "utf8"))).toMatchObject({
      format: RECORD_FORMAT,
      kind: "waiver",
      commit: head,
    });
  });

  it("shows the waiver command with a placeholder when the data folder is unknown", () => {
    const r = repo();
    const result = waive(r.dir, []);
    expect(result.stderr).toBe(`review gate: give a reason: ${waiverCommand(undefined)}\n`);
  });

  it("shows the waiver command under REVIEW_GATE_DATA when it is set", () => {
    const r = repo();
    const result = waive(r.dir, [], WAIVE, { REVIEW_GATE_DATA: "/data/sample" });
    expect(result.stderr).toBe(`review gate: give a reason: ${waiverCommand("/data/sample")}\n`);
  });

  it("finds its data folder when run through the data folder's current link", () => {
    const r = repo();
    const data = tempDir("review-gate-data-");
    fs.symlinkSync(path.dirname(import.meta.dirname), path.join(data, "current"));
    const script = path.join(data, "current", "scripts", "waive.mjs");
    const result = waive(r.dir, [], script, { REVIEW_GATE_DATA: "/data/other" });
    expect(result.stderr).toBe(`review gate: give a reason: ${waiverCommand(data)}\n`);
  });
});
