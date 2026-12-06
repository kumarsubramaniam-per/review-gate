// Types for verdict.mjs, which stays plain JavaScript so Claude Code hooks and git hooks run it with `node` and no
// build step.
import type { Effort, Severity } from "./config.mjs";

export type Counts = { important: number; pre_existing: number; nit: number };
export type Snapshot = { head: string; branch: string | null; clean: boolean };
// A start note as on-agent-start.mjs writes it; `format` is checked, so an older or newer note is not trusted.
export type StartNote = Snapshot & { format?: unknown; agentId?: string; cwd?: string; startedAt?: string };
export type Reason =
  | "pass"
  | "no-start-note"
  | "bad-start-note"
  | "dirty-at-start"
  | "dirty-now"
  | "head-moved"
  | "default-branch"
  | "detached-head"
  | "unknown-default-branch"
  | "low-effort"
  | "unknown-effort"
  | "targeted-review"
  | "no-verdict"
  | "bad-verdict"
  | "blocking-findings"
  | "settings-error";

export const REASON_TEXT: Record<Reason, string>;
export function parseFindings(
  message: string | undefined,
): { ok: true; counts: Counts } | { ok: false; reason: "no-verdict" | "bad-verdict" };
export function isPlainReview(description: string | undefined): boolean;
export function isAcceptedEffort(effort: string | undefined, minEffort: Effort | string | undefined): boolean;
export function judgeReview(input: {
  start: StartNote | null;
  now: Snapshot;
  effort?: string;
  description?: string;
  message?: string;
  defaultBranch: string | null;
  settings: { minEffort: Effort; blockOn: readonly Severity[] };
}): { pass: boolean; reason: Reason; counts: Counts | null };
