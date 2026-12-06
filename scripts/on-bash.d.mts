// Types for on-bash.mjs, which stays plain JavaScript so Claude Code runs it with `node` and no build step.
export function shouldDeny(command: string): string | null;
export function decide(input: unknown): string | null;
