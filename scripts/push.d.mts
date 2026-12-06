// Types for push.mjs, which stays plain JavaScript so the git hook runs it with `node` and no build step.
import type { Effort, Severity } from "./config.mjs";

export type PushRef = { localRef: string; localSha: string; remoteRef: string; remoteSha: string };

export function parsePushLines(stdin: string): PushRef[];
export function isValidRecord(record: unknown, commit: string): boolean;
export type PushSettings = { minEffort: Effort; blockOn: readonly Severity[] };
export function recordMeetsSettings(
  record: { kind?: unknown; effort?: unknown; counts?: unknown },
  settings: PushSettings,
): boolean;
export function checkPush(
  refs: PushRef[],
  deps: { resolveCommit(sha: string): string; readRecord(commit: string): unknown | null; settings: PushSettings },
): { allowed: boolean; missing: { commit: string; localRef: string; reason: "no-record" | "below-settings" }[] };
export function lastNoPassReason(logText: string, commit: string): string | null;
export function waiverCommand(dataDir: string | undefined): string;
