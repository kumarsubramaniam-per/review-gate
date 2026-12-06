---
name: remove
description: Remove review-gate's git pre-push hook from this project; with --purge, also delete the gate's records.
disable-model-invocation: true
argument-hint: "[--purge]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/remove.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}") Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/remove.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}" --purge)
---

Remove the review gate from this project.

From the project's top folder, run exactly one of these commands:

- If the arguments ask to purge or delete the records, for example `--purge` (arguments: `$ARGUMENTS`):

  ```sh
  node "${CLAUDE_PLUGIN_ROOT}/scripts/remove.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}" --purge
  ```

- Otherwise (no arguments, or anything else):

  ```sh
  node "${CLAUDE_PLUGIN_ROOT}/scripts/remove.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}"
  ```

Then show its output to the user verbatim, without summarizing it.

If it refuses (exit code 1), stop there. Do not retry, and do not work around the refusal: never edit or delete git
hooks, git config or any other file by hand. The output says why it refused; leave the next step to the user.
