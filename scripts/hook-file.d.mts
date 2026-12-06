// Types for hook-file.mjs, which stays plain JavaScript so setup and remove run it with `node` and no build step.

export const MARKER: "# managed by review-gate";
export function shellQuote(s: string): string;
export function prePushScript(dataDir: string): string;
export function hookState(file: string): "absent" | "ours" | "foreign";
export function chainInstructions(dataDir: string, file: string): string;
export function hooksDir(
  cwd: string,
): { ok: true; dir: string } | { ok: false; error: string; outside?: true };
