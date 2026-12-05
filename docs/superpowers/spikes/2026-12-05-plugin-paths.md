# Spike: how plugin paths reach hooks and commands

*2026-12-05, Claude Code 2.1.337, macOS. A scratch plugin (`spike-probe`) installed at project scope from a local
directory marketplace (`spike-local`) into a throwaway repo under the OS temp folder, then removed. The probe logged
only `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA`, `CLAUDE_PROJECT_DIR` and `CLAUDECODE`. Docs checked the same day:
code.claude.com/docs/en/plugins-reference, /skills, /hooks.*

| Question | Answer (observed) |
|---|---|
| Do hook commands see the data folder? | Yes, both ways: `${CLAUDE_PLUGIN_DATA}` is substituted in `hooks.json`, and `CLAUDE_PLUGIN_DATA` and `CLAUDE_PLUGIN_ROOT` are in the hook's environment (`SessionStart` and `SubagentStart`). `CLAUDECODE=1` too. |
| Where is the data folder? | `~/.claude/plugins/data/<plugin>-<marketplace>/` (docs: the plugin id with every character other than a letter, digit, `_` or `-` replaced by `-`). It exists, empty, right after install. Docs: it is deleted when the plugin is uninstalled from its last scope, unless `--keep-data`. |
| Command and skill text | `${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_DATA}` are both filled in before Claude sees the text. Neither is in the environment of a Bash command Claude runs. |
| Project-scope `SessionStart` | Runs; hook `cwd` and `input.cwd` are the project folder; `source` is `startup`. |
| `commands/` or `skills/` | Docs: "Prefer `skills/` for new plugins"; `commands/` is the older format and still works. Both showed as `/spike-probe:<name>`. |
| Surprise | With a local *directory* marketplace, `CLAUDE_PLUGIN_ROOT` is the source folder itself, not the copy under `~/.claude/plugins/cache/` that `installed_plugins.json` lists. So the root's path shape cannot be relied on. |

## Decisions for the plan

- `setup.mjs` is told the data folder: the setup skill runs
  `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}"`. No deriving it from the
  root's path (the surprise above would break that for local installs).
- `on-session-start.mjs` reads `CLAUDE_PLUGIN_DATA` and `CLAUDE_PLUGIN_ROOT` from its environment.
- `/review-gate:setup` and `/review-gate:remove` are skills (`skills/setup/SKILL.md`, `skills/remove/SKILL.md`).
- The README says uninstalling deletes the data folder (so the `current` link goes and pushes are refused until
  `/review-gate:remove` or a reinstall), and that a local development install runs straight from the working copy.
