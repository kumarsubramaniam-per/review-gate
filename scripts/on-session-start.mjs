// review-gate, Claude Code SessionStart hook: points <plugin data folder>/current at this plugin version, so the
// projects' git pre-push hooks run the installed version's check-push.mjs (see paths.mjs).
// Always exits 0 and prints nothing: it runs at the start of every session where the plugin is enabled, in any
// folder. If the link cannot be made, the previous one (if any) stays, and a push with no working link is refused
// by the pre-push hook itself.

import fs from "node:fs";
import { linkCurrent } from "./paths.mjs";

try {
  // The hook input on stdin is not needed; read it so Claude Code is never left writing to a closed pipe.
  fs.readFileSync(0);
} catch {
  // No stdin: fine.
}

try {
  const dataDir = process.env.CLAUDE_PLUGIN_DATA;
  const pluginRoot = process.env.CLAUDE_PLUGIN_ROOT;
  // Without both, there is nothing safe to link; do nothing rather than guess a folder. A `current` that is not a
  // link ("not-a-link") is left alone without a word: /review-gate:setup is where that gets reported.
  if (dataDir && pluginRoot) linkCurrent(dataDir, pluginRoot);
} catch {
  // Unwritable data folder or another file error: keep whatever link was there.
}
process.exit(0);
