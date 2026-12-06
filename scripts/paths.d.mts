// Types for paths.mjs, which stays plain JavaScript so the hooks run it with `node` and no build step.
export function linkCurrent(dataDir: string, pluginRoot: string): "linked" | "not-a-link";
