// Checks the plugin's wiring: hooks/hooks.json runs the right script for each Claude Code event, every script it or
// a skill names exists, and there is no commands/ folder (the plugin's commands are skills).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The repo root is one folder up from scripts/.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readHooks = () => JSON.parse(fs.readFileSync(path.join(root, "hooks", "hooks.json"), "utf8"));
const commandFor = (script: string) => `node "\${CLAUDE_PLUGIN_ROOT}/scripts/${script}.mjs"`;

describe("hooks/hooks.json", () => {
  // Each event, the matcher it must have (undefined: none, so it runs every time) and the script it runs.
  const expected: [string, string | undefined, string][] = [
    ["SessionStart", undefined, "on-session-start"],
    ["SubagentStart", undefined, "on-agent-start"],
    ["SubagentStop", undefined, "on-agent-stop"],
    ["PreToolUse", "Bash", "on-bash"],
  ];

  it("wires exactly the four events", () => {
    expect(Object.keys(readHooks().hooks).sort()).toEqual(expected.map(([event]) => event).sort());
  });

  it.each(expected)("%s runs one command hook (matcher %s) for %s.mjs, which exists", (event, matcher, script) => {
    const groups = readHooks().hooks[event];
    expect(groups).toHaveLength(1);
    expect(groups[0].matcher).toBe(matcher);
    expect(groups[0].hooks).toEqual([{ type: "command", command: commandFor(script) }]);
    expect(fs.existsSync(path.join(root, "scripts", `${script}.mjs`))).toBe(true);
  });
});

describe("skills", () => {
  const skillFiles = fs
    .readdirSync(path.join(root, "skills"))
    .map((name) => path.join(root, "skills", name, "SKILL.md"))
    .filter((file) => fs.existsSync(file));

  it("has skills to check", () => {
    expect(skillFiles.length).toBeGreaterThan(0);
  });

  it.each(skillFiles.map((file) => [path.relative(root, file), file]))(
    "%s names only plugin scripts that exist",
    (_name, file) => {
      const text = fs.readFileSync(file, "utf8");
      const scripts = [...text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"'`)]+)/g)].map((m) => m[1]);
      expect(scripts.length).toBeGreaterThan(0);
      for (const script of scripts) {
        expect(script).toMatch(/^scripts\/[\w-]+\.mjs$/);
        expect(fs.existsSync(path.join(root, script))).toBe(true);
      }
    },
  );

  // Claude Code lets a skill run, without asking, a Bash command matching one of its allowed-tools entries, where *
  // stands for any text. Every command a skill tells Claude to run must be allowed that way.
  const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const allows = (pattern: string, command: string) =>
    new RegExp(`^${pattern.split("*").map(escapeRegExp).join(".*")}$`).test(command);

  it.each(skillFiles.map((file) => [path.relative(root, file), file]))(
    "%s allows exactly the commands it runs",
    (_name, file) => {
      const text = fs.readFileSync(file, "utf8");
      const allowedLine = text.split("\n").find((line) => line.startsWith("allowed-tools:")) ?? "";
      const patterns = [...allowedLine.matchAll(/Bash\(([^)]*)\)/g)].map((m) => m[1]);
      const commands = [...text.matchAll(/```sh\n\s*([^\n]+)\n\s*```/g)].map((m) => m[1].trim());
      expect(commands.length).toBeGreaterThan(0);
      for (const command of commands) {
        expect(patterns.some((pattern) => allows(pattern, command)), command).toBe(true);
      }
    },
  );

  it("remove passes the data folder and offers --purge as its argument", () => {
    const text = fs.readFileSync(path.join(root, "skills", "remove", "SKILL.md"), "utf8");
    expect(text).toContain('argument-hint: "[--purge]"');
    const commands = [...text.matchAll(/```sh\n\s*([^\n]+)\n\s*```/g)].map((m) => m[1].trim());
    expect(commands.sort()).toEqual(
      [
        'node "${CLAUDE_PLUGIN_ROOT}/scripts/remove.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}"',
        'node "${CLAUDE_PLUGIN_ROOT}/scripts/remove.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}" --purge',
      ].sort(),
    );
  });
});

it("has no commands/ folder", () => {
  expect(fs.existsSync(path.join(root, "commands"))).toBe(false);
});
