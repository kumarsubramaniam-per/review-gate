import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkPush, isValidRecord, lastNoPassReason, parsePushLines, waiverCommand } from "./push.mjs"; // types from push.d.mts
import { RECORD_FORMAT, stateDir, writeJson } from "./state.mjs";
import { installTestHook, makeBareRemote, makeRepo } from "./test-repo";

// Tests for the push check: the pure logic with stub lookups, then real pushes from a throwaway repo into a throwaway
// bare remote, through a stand-in pre-push hook that runs check-push.mjs.
const ZERO = "0".repeat(40);
const A = "a".repeat(40);
const B = "b".repeat(40);
const ref = (localSha: string, localRef = "refs/heads/feature", remoteSha = ZERO) => ({
  localRef,
  localSha,
  remoteRef: localRef,
  remoteSha,
});
const deps = (records: Record<string, unknown>) => ({
  resolveCommit: (sha: string) => sha,
  readRecord: (commit: string) => records[commit] ?? null,
});
const review = (commit: string) => ({ format: RECORD_FORMAT, kind: "review", commit });

describe("parsePushLines", () => {
  it("reads one ref per line", () => {
    expect(parsePushLines(`refs/heads/x ${A} refs/heads/x ${ZERO}\nrefs/tags/t ${B} refs/tags/t ${ZERO}\n`)).toEqual([
      { localRef: "refs/heads/x", localSha: A, remoteRef: "refs/heads/x", remoteSha: ZERO },
      { localRef: "refs/tags/t", localSha: B, remoteRef: "refs/tags/t", remoteSha: ZERO },
    ]);
  });

  it("reads an empty input as no refs", () => {
    expect(parsePushLines("")).toEqual([]);
  });

  it("throws on a line without four fields", () => {
    expect(() => parsePushLines(`refs/heads/x ${A} refs/heads/x`)).toThrow("unexpected pre-push input");
  });
});

describe("checkPush", () => {
  it("allows a commit with a review record", () => {
    expect(checkPush([ref(A)], deps({ [A]: review(A) }))).toEqual({ allowed: true, missing: [] });
  });

  it("allows a commit with a waiver record", () => {
    expect(checkPush([ref(A)], deps({ [A]: { format: RECORD_FORMAT, kind: "waiver", commit: A } })).allowed).toBe(true);
  });

  it("refuses a commit without a record and lists it", () => {
    expect(checkPush([ref(A)], deps({}))).toEqual({
      allowed: false,
      missing: [{ commit: A, localRef: "refs/heads/feature" }],
    });
  });

  it("skips deletions, which need no record", () => {
    expect(checkPush([ref(ZERO, "refs/heads/feature", A)], deps({})).allowed).toBe(true);
  });

  it("checks a new branch like any other push", () => {
    expect(checkPush([ref(A, "refs/heads/new", ZERO)], deps({})).allowed).toBe(false);
  });

  it.each([
    ["a record for another commit", review(B)],
    ["a record of an unknown kind", { format: RECORD_FORMAT, kind: "other", commit: A }],
    ["a record that is not an object", "review"],
  ])("does not count %s", (_name, record) => {
    expect(checkPush([ref(A)], deps({ [A]: record })).allowed).toBe(false);
  });

  it("refuses when one of several refs lacks a record, naming only that one", () => {
    const result = checkPush([ref(A), ref(B, "refs/heads/other")], deps({ [A]: review(A) }));
    expect(result).toEqual({
      allowed: false,
      missing: [{ commit: B, localRef: "refs/heads/other" }],
    });
  });

  it("checks the commit a tag points to", () => {
    const tagObject = "c".repeat(40);
    const result = checkPush([ref(tagObject, "refs/tags/v1")], {
      resolveCommit: (sha: string) => (sha === tagObject ? A : sha),
      readRecord: (commit: string) => (commit === A ? review(A) : null),
    });
    expect(result.allowed).toBe(true);
  });
});

describe("lastNoPassReason", () => {
  const line = (commit: string, outcome: string, reason: string) =>
    JSON.stringify({ event: "review", outcome, reason, commit });

  it("returns the latest no-pass reason for the commit", () => {
    const log = [line(A, "no-pass", "dirty-now"), line(B, "no-pass", "low-effort"), line(A, "no-pass", "head-moved")];
    expect(lastNoPassReason(log.join("\n"), A)).toBe("head-moved");
  });

  it("skips passes, other events and unparsable lines", () => {
    const log = [line(A, "no-pass", "dirty-now"), "{broken", line(A, "pass", "pass"), '{"event":"push"}'];
    expect(lastNoPassReason(log.join("\n"), A)).toBe("dirty-now");
  });

  it("returns null when the commit has no failed review", () => {
    expect(lastNoPassReason(line(B, "no-pass", "dirty-now"), A)).toBeNull();
  });
});

describe("the pre-push hook", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
  });

  // A throwaway repo with a bare remote and the stand-in hook; the data folder is a made-up temp path.
  function setup() {
    const r = makeRepo();
    const remote = makeBareRemote();
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-data-"));
    cleanups.push(r.cleanup, remote.cleanup, () => fs.rmSync(data, { recursive: true, force: true }));
    r.run(["remote", "add", "origin", remote.dir]);
    installTestHook(r.dir, data);
    return Object.assign(r, { data });
  }
  const push = (dir: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
    spawnSync("git", ["push", "-q", "origin", ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, CLAUDECODE: "", ...env },
    });
  const record = (dir: string, commit: string) =>
    writeJson(path.join(stateDir(dir), "passed", `${commit}.json`), review(commit));
  const head = (r: ReturnType<typeof makeRepo>) => r.run(["rev-parse", "HEAD"]);

  it("refuses a push with no pass record, even before the gate's folder exists", () => {
    const r = setup();
    expect(fs.existsSync(stateDir(r.dir))).toBe(false);
    const result = push(r.dir, ["feature"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("review gate: push refused.");
    expect(result.stderr).toContain(head(r).slice(0, 7));
    expect(result.stderr).toContain("Run /code-review (medium or higher)");
    expect(result.stderr).toContain(waiverCommand(r.data));
  });

  it("names the last failed review's reason", () => {
    const r = setup();
    const line = { event: "review", outcome: "no-pass", reason: "dirty-now", commit: head(r) };
    fs.mkdirSync(stateDir(r.dir), { recursive: true });
    fs.writeFileSync(path.join(stateDir(r.dir), "log.jsonl"), `${JSON.stringify(line)}\n`);
    expect(push(r.dir, ["feature"]).stderr).toContain("not clean when the review finished");
  });

  it("prints no text for a logged reason that is only an inherited property name", () => {
    const r = setup();
    const line = { event: "review", outcome: "no-pass", reason: "constructor", commit: head(r) };
    fs.mkdirSync(stateDir(r.dir), { recursive: true });
    fs.writeFileSync(path.join(stateDir(r.dir), "log.jsonl"), `${JSON.stringify(line)}\n`);
    const result = push(r.dir, ["feature"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).not.toContain("last review:");
    expect(result.stderr).not.toContain("function");
  });

  it("logs an error refusal with the reason code only", () => {
    // A line of refs without four fields is an error; check-push.mjs is run directly, as the hook would run it.
    const r = setup();
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, "check-push.mjs")], {
      cwd: r.dir,
      input: "zebra-quartz-marker\n",
      encoding: "utf8",
      env: { ...process.env, CLAUDECODE: "" },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^review gate: push refused: [^\n]+\n$/);
    const log = fs.readFileSync(path.join(stateDir(r.dir), "log.jsonl"), "utf8");
    expect(log.trim().split("\n").map((l) => JSON.parse(l))).toEqual([
      { time: expect.any(String), event: "push", outcome: "refused", reason: "error" },
    ]);
    expect(log).not.toContain("zebra-quartz-marker");
  });

  it("allows a push with a pass record and logs it", () => {
    const r = setup();
    record(r.dir, head(r));
    expect(push(r.dir, ["feature"]).status).toBe(0);
    const event = JSON.parse(fs.readFileSync(path.join(stateDir(r.dir), "log.jsonl"), "utf8").trim());
    expect(event).toMatchObject({ event: "push", outcome: "allowed", commits: [head(r)] });
  });

  it("gates the same way whether or not Claude Code is pushing", () => {
    const r = setup();
    expect(push(r.dir, ["feature"], { CLAUDECODE: "1" }).status).not.toBe(0);
    expect(push(r.dir, ["feature"], { CLAUDECODE: "" }).status).not.toBe(0);
  });

  it("allows an annotated tag on a recorded commit and refuses one on an unrecorded commit", () => {
    const r = setup();
    record(r.dir, head(r));
    r.run(["tag", "-a", "v1", "-m", "first"]);
    expect(push(r.dir, ["v1"]).status).toBe(0);
    r.commit("second");
    r.run(["tag", "-a", "v2", "-m", "second"]);
    expect(push(r.dir, ["v2"]).status).not.toBe(0);
  });

  it("allows deleting a remote branch without any record", () => {
    const r = setup();
    record(r.dir, head(r));
    expect(push(r.dir, ["feature"]).status).toBe(0);
    fs.rmSync(path.join(stateDir(r.dir), "passed"), { recursive: true });
    expect(push(r.dir, [":feature"]).status).toBe(0);
  });

  it("allows a reviewed commit to any branch, the default branch included (branch protection is the host's job)", () => {
    const r = setup();
    record(r.dir, head(r));
    expect(push(r.dir, ["feature:main"]).status).toBe(0);
  });

  it("accepts a record written from a worktree for a push from the main tree", () => {
    const r = setup();
    const wt = `${r.dir}-wt`;
    cleanups.push(() => fs.rmSync(wt, { recursive: true, force: true }));
    r.run(["worktree", "add", "-q", wt, "-b", "other"]);
    record(wt, head(r));
    expect(push(r.dir, ["feature"]).status).toBe(0);
  });
});

describe("record format", () => {
  it.each([
    ["without a format", { kind: "review", commit: A }],
    ["with another format", { format: 2, kind: "review", commit: A }],
  ])("does not count a record %s", (_name, record) => {
    expect(isValidRecord(record, A)).toBe(false);
    expect(checkPush([ref(A)], deps({ [A]: record })).allowed).toBe(false);
  });

  it("counts a record in the current format", () => {
    expect(isValidRecord(review(A), A)).toBe(true);
  });
});

describe("waiverCommand", () => {
  it("names waive.mjs under the data folder's current link", () => {
    expect(waiverCommand("/data/review-gate")).toBe('node "/data/review-gate/current/scripts/waive.mjs" "<reason>"');
  });

  it.each([undefined, ""])("shows a placeholder when the data folder is unknown (%s)", (dataDir) => {
    expect(waiverCommand(dataDir)).toBe('node "<plugin data folder>/current/scripts/waive.mjs" "<reason>"');
  });
});

describe("the pre-push hook with project settings", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
  });

  // A throwaway repo with a bare remote, the stand-in hook and the given settings file text (left untracked).
  function setup(settings: string) {
    const r = makeRepo();
    const remote = makeBareRemote();
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-data-"));
    cleanups.push(r.cleanup, remote.cleanup, () => fs.rmSync(data, { recursive: true, force: true }));
    r.run(["remote", "add", "origin", remote.dir]);
    installTestHook(r.dir, data);
    fs.mkdirSync(path.join(r.dir, ".claude"));
    fs.writeFileSync(path.join(r.dir, ".claude", "review-gate.json"), settings);
    return r;
  }
  const push = (dir: string, env: NodeJS.ProcessEnv) =>
    spawnSync("git", ["push", "-q", "origin", "feature"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, CLAUDECODE: "", ...env },
    });
  const logEvents = (dir: string) =>
    fs
      .readFileSync(path.join(stateDir(dir), "log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));

  it("with gateEveryone false, lets a push outside Claude Code through and logs it as not gated", () => {
    const r = setup('{"gateEveryone": false}');
    const { CLAUDECODE: _unset, ...env } = process.env;
    const result = spawnSync("git", ["push", "-q", "origin", "feature"], { cwd: r.dir, encoding: "utf8", env });
    expect(result.status).toBe(0);
    expect(logEvents(r.dir)).toEqual([expect.objectContaining({ event: "push", outcome: "not-gated" })]);
  });

  it("with gateEveryone false, still refuses a push from Claude Code", () => {
    const r = setup('{"gateEveryone": false}');
    const result = push(r.dir, { CLAUDECODE: "1" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("review gate: push refused.");
  });

  it("refuses any push when the settings file is invalid, naming the file in one line", () => {
    const r = setup('{"gateEveryone": "sometimes"}');
    const result = push(r.dir, {});
    expect(result.status).not.toBe(0);
    // Git adds its own "error: failed to push some refs" line after the hook's output.
    const gateLines = result.stderr.trim().split("\n").filter((l) => !l.startsWith("error: "));
    expect(gateLines).toHaveLength(1);
    expect(gateLines[0]).toMatch(/^review gate: push refused: \.claude\/review-gate\.json: /);
    expect(result.stderr).toContain("; fix or remove .claude/review-gate.json");
    const events = logEvents(r.dir);
    expect(events).toEqual([expect.objectContaining({ event: "push", outcome: "refused", reason: "settings-error" })]);
    expect(JSON.stringify(events)).not.toContain("sometimes");
  });

  it("names the project's minimum effort in the refusal", () => {
    const r = setup('{"minEffort": "high"}');
    expect(push(r.dir, {}).stderr).toContain("Run /code-review (high or higher)");
  });
});
