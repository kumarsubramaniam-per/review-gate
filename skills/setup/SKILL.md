---
name: setup
description: Install review-gate's git pre-push hook in this project, so a push is refused until a local /code-review has passed on the commit.
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs" *)
---

Install the review gate in this project.

From the project's top folder, run exactly this one command:

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}"
```

Then show its output to the user verbatim, without summarizing it.

If it refuses (exit code 1), stop there. Do not retry, and do not work around the refusal: never edit git hooks, git
config or any other file by hand. The output says why it refused and what the user can do; leave that choice to
them.
