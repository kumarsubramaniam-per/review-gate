// Types for config.mjs, which stays plain JavaScript so Claude Code hooks and git hooks run it with `node` and no
// build step.

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type Severity = "important" | "pre_existing" | "nit";
export type Settings = { minEffort: Effort; blockOn: Severity[]; gateEveryone: boolean };
export type SettingsResult = { ok: true; settings: Settings } | { ok: false; error: string };

export const SETTINGS_FILE: ".claude/review-gate.json";
export const DEFAULT_SETTINGS: Readonly<{
  minEffort: Effort;
  blockOn: readonly Severity[];
  gateEveryone: boolean;
}>;
export function parseSettings(text: string | null): SettingsResult;
export function readSettings(worktreeRoot: string): SettingsResult;
