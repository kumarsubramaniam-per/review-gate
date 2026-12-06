// Tests for config.mjs: reading and checking the optional per-project settings file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, SETTINGS_FILE, parseSettings, readSettings } from "./config.mjs";

const DEFAULTS = { minEffort: "medium", blockOn: ["important", "pre_existing"], gateEveryone: true };

// Expects a settings error whose one-line message names the file and contains `fragment`.
function expectError(text: string | null, fragment?: string) {
  const result = parseSettings(text);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.startsWith(`${SETTINGS_FILE}: `)).toBe(true);
  expect(result.error).not.toContain("\n");
  if (fragment) expect(result.error).toContain(fragment);
}

describe("constants", () => {
  it("names the settings file and its defaults", () => {
    expect(SETTINGS_FILE).toBe(".claude/review-gate.json");
    expect(DEFAULT_SETTINGS).toEqual(DEFAULTS);
  });
});

describe("parseSettings", () => {
  it("uses the defaults when there is no file", () => {
    expect(parseSettings(null)).toEqual({ ok: true, settings: DEFAULTS });
  });

  it("uses the defaults for an empty object", () => {
    expect(parseSettings("{}")).toEqual({ ok: true, settings: DEFAULTS });
  });

  it("takes a given minEffort and defaults the rest", () => {
    expect(parseSettings('{"minEffort":"high"}')).toEqual({
      ok: true,
      settings: { ...DEFAULTS, minEffort: "high" },
    });
  });

  it("accepts an empty blockOn list", () => {
    expect(parseSettings('{"blockOn":[]}')).toEqual({ ok: true, settings: { ...DEFAULTS, blockOn: [] } });
  });

  it("accepts every setting at once, with duplicate blockOn entries", () => {
    const text = '{"minEffort":"max","blockOn":["nit","nit"],"gateEveryone":false}';
    expect(parseSettings(text)).toEqual({
      ok: true,
      settings: { minEffort: "max", blockOn: ["nit", "nit"], gateEveryone: false },
    });
  });

  it("returns a fresh object that callers cannot use to change the defaults", () => {
    const first = parseSettings(null);
    if (!first.ok) throw new Error("expected defaults");
    try {
      first.settings.blockOn.push("nit");
      first.settings.minEffort = "low";
    } catch {
      // A frozen copy is fine too; what matters is that the defaults stay the same.
    }
    expect(DEFAULT_SETTINGS).toEqual(DEFAULTS);
    expect(parseSettings(null)).toEqual({ ok: true, settings: DEFAULTS });
  });

  it("rejects an unknown setting", () => expectError('{"color":1}', 'unknown setting "color"'));
  it("rejects an unknown minEffort", () => expectError('{"minEffort":"huge"}', "minEffort"));
  it("rejects a non-string minEffort", () => expectError('{"minEffort":3}', "minEffort"));
  it("rejects a blockOn that is not a list", () => expectError('{"blockOn":"nit"}', "blockOn"));
  it("rejects an unknown blockOn value", () => expectError('{"blockOn":["severe"]}', "blockOn"));
  it("rejects a non-boolean gateEveryone", () => expectError('{"gateEveryone":"yes"}', "gateEveryone"));
  it("rejects invalid JSON", () => expectError("{not json"));
  it("rejects a top-level null", () => expectError("null"));
  it("rejects a top-level list", () => expectError("[]"));
  it("rejects a top-level string", () => expectError('"x"'));
  it("rejects a leading byte-order mark", () => expectError("\uFEFF{}"));
  it("rejects a __proto__ key as an unknown setting", () =>
    expectError('{"__proto__":1}', 'unknown setting "__proto__"'));
  it("rejects a number in blockOn", () => expectError('{"blockOn":[1]}', "blockOn"));
  it("rejects null in blockOn", () => expectError('{"blockOn":[null]}', "blockOn"));
  // The JSON text holds the escape \n, so the parsed key contains a real newline; the message must stay one line.
  it("keeps the message on one line for a key with a newline", () =>
    expectError('{"a\\nb":1}', "unknown setting"));

  it("names the allowed values for a bad minEffort", () =>
    expectError('{"minEffort":"huge"}', "low, medium, high, xhigh, max"));
  it("names the allowed values for a bad blockOn entry", () =>
    expectError('{"blockOn":["severe"]}', "important, pre_existing, nit"));
});

describe("readSettings", () => {
  let dir: string;

  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  function tempRoot() {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-gate-"));
    return dir;
  }

  it("uses the defaults when the file is missing", () => {
    expect(readSettings(tempRoot())).toEqual({ ok: true, settings: DEFAULTS });
  });

  it("reads a valid file", () => {
    const root = tempRoot();
    fs.mkdirSync(path.join(root, ".claude"));
    fs.writeFileSync(path.join(root, SETTINGS_FILE), '{"gateEveryone":false}');
    expect(readSettings(root)).toEqual({ ok: true, settings: { ...DEFAULTS, gateEveryone: false } });
  });

  it("reports an invalid file with an error naming the file", () => {
    const root = tempRoot();
    fs.mkdirSync(path.join(root, ".claude"));
    fs.writeFileSync(path.join(root, SETTINGS_FILE), '{"minEffort":"huge"}');
    const result = readSettings(root);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.startsWith(".claude/review-gate.json: ")).toBe(true);
  });

  it("fails closed when the file cannot be read", () => {
    const root = tempRoot();
    // A folder where the file should be: reading it fails with something other than "missing".
    fs.mkdirSync(path.join(root, SETTINGS_FILE), { recursive: true });
    const result = readSettings(root);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.startsWith(".claude/review-gate.json: ")).toBe(true);
      expect(result.error).not.toContain("\n");
      expect(result.error).toContain("EISDIR");
    }
  });
});
