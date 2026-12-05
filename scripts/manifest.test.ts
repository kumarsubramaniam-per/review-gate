// Checks the plugin's packaging files: the plugin manifest, the marketplace listing and the licence.
// Claude Code reads the two manifests when someone installs the plugin, so a typo here breaks installation.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The repo root is one folder up from scripts/.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (relative: string) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));

describe("plugin.json", () => {
  it("names the plugin, its version, licence, author and repository", () => {
    const plugin = readJson(".claude-plugin/plugin.json");
    expect(plugin.name).toBe("review-gate");
    expect(plugin.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(plugin.license).toBe("MIT");
    expect(plugin.author.name).toBe("Kumar Subramaniam");
    expect(plugin.repository).toMatch(/kumarsubramaniam-per\/review-gate$/);
  });
});

describe("marketplace.json", () => {
  it("lists exactly one plugin, review-gate, at the same version as plugin.json", () => {
    const plugin = readJson(".claude-plugin/plugin.json");
    const marketplace = readJson(".claude-plugin/marketplace.json");
    expect(marketplace.name).toBe("kumarsubramaniam-per");
    expect(marketplace.plugins).toHaveLength(1);
    expect(marketplace.plugins[0].name).toBe("review-gate");
    expect(marketplace.plugins[0].version).toBe(plugin.version);
  });
});

describe("LICENSE", () => {
  it("is the MIT licence with the owner's copyright line", () => {
    const licence = fs.readFileSync(path.join(root, "LICENSE"), "utf8");
    expect(licence.startsWith("MIT License")).toBe(true);
    expect(licence).toContain("Copyright (c) 2026 Kumar Subramaniam");
  });
});
