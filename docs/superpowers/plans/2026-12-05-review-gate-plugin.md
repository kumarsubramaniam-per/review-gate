# review-gate plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Package story-search's local review gate as a public Claude Code plugin that refuses a `git push` until a
local `/code-review` has passed on each pushed tip (or the owner waived it).

**Architecture:** Plain Node ES modules in `scripts/`: pure deciding logic (`verdict`, `push`, `config`, `paths`)
plus thin entry scripts wired to Claude Code hooks (`hooks/hooks.json`), two slash commands, and a per-project git
`pre-push` hook that calls the plugin through a fixed link, `<plugin data folder>/current`, refreshed at every
session start.

**Tech Stack:** Node ≥ 20.11 built-ins only at runtime (`import.meta.dirname`; checked on 24.21.0), git (checked on
2.39.5), POSIX `sh`; vitest (dev only); GitHub Actions on Linux.

**Spec:** `docs/superpowers/specs/2026-12-05-review-gate-plugin-design.md`. Port source (read-only):
`../story-search/tools/review-gate/` at commit `bd5d79d`; its design
`../story-search/docs/superpowers/specs/2026-12-05-review-gate-design.md`.

## Global Constraints

- No runtime dependencies (Node built-ins only); vitest is the only dev dependency. **Ask the owner before any
  `npm install`.**
- Fail closed: any error, missing file, unknown format or invalid setting → no pass record and a refused push, with a
  one-line message saying why and what to do.
- Logs and records hold ids, commits, branch names, efforts, counts, reason codes and the owner's waiver reason only.
- Nothing specific to any project or person in code, messages or examples; tests use made-up neutral text.
- Git behaviour is tested only in throwaway repos under `os.tmpdir()`, never this repo's `.git`.
- macOS and Linux only; no Windows code paths.
- Plugin name `review-gate`; marketplace name `kumarsubramaniam-per`; licence MIT, copyright Kumar Subramaniam.
- Every record and start note carries `"format": 1`; readers treat any other value as no record.
- Hook marker line in the project's `pre-push`: `# managed by review-gate`.
- Settings file `.claude/review-gate.json`: `minEffort` (`low|medium|high|xhigh|max`, default `medium`), `blockOn`
  (array of `important|pre_existing|nit`, default `["important","pre_existing"]`), `gateEveryone` (boolean, default
  `true`). Unknown keys, wrong types or unknown values are a settings error.
- Claude Code hook scripts always exit 0, print nothing for unrelated agents/commands, and write output with
  `fs.writeSync` (never async writes before `process.exit`).
- Keep every source fix: closing fence must start a line; start note written once per agent; `--no-optional-locks`;
  no `--path-format`; synchronous writes before exit; `unknown-effort` reason; one-line errors.
- Commit only when the owner asks; never push; do not create the GitHub repo.

## Decisions on the carried-over gaps (design, "Known gaps")

- **Shared temp file name in `writeJson`: fix** (temp name gets `process.pid` and a random suffix). Cheap, and two
  hooks writing the same record at once is possible in a plugin that runs in every session.
- **Default branch assumed `main` without `origin/HEAD`: keep**, documented in the README's limits.
- **Exact command match and lowercase `json` fence: keep** (fail closed), documented.
- **New branch with no new commits pushed from the default branch is refused: keep** (waiver), documented.

## Review Focus

1. **A data folder path with spaces or a single quote** (`$HOME` like `/Users/a b`): the generated `pre-push` must
   still find `check-push.mjs`; expected: it runs, never word-splits or breaks out of the quotes. Test in Task 7.
2. **The `current` link dangling** after `/plugin uninstall` or a cache clean: expected: push refused with the
   "plugin not found" line, never a Node stack trace. Test in Task 7.
3. **A settings file that is valid JSON but not an object** (`null`, `[]`, `"x"`), or has a byte-order mark:
   expected: settings error naming the file, not a crash or the defaults. Test in Task 3.
4. **Hooks firing in folders that never ran setup**: not a git repo, a bare repo, a repo with no commits yet, or
   `CLAUDE_PLUGIN_DATA` unset: expected: exit 0, empty stdout and stderr. Tests in Tasks 4 and 5.
5. **`core.hooksPath` set to a path inside this clone's `.git`** (e.g. `.git/hooks`, relative or absolute): expected:
   setup accepts it and writes there; a path outside `.git` (repo-relative like `.githooks`, or global) is refused.
   Test in Task 7.

---

### Task 1: Spike: how plugin data and paths reach hooks and commands

Not TDD: this answers questions the later tasks depend on. Nothing from the spike is committed except the notes.

**Files:**
- Create (outside the repo): `$TMPDIR/review-gate-spike/` holding a scratch marketplace and plugin
- Create: `docs/superpowers/spikes/2026-12-05-plugin-paths.md` (findings)

**Interfaces:**
- Produces: answers that fix where the data folder comes from in Task 6 and the command files in Task 7:
  1. Does a hook command see `${CLAUDE_PLUGIN_DATA}` substituted in `hooks.json`? As an environment variable?
  2. Is the data folder `~/.claude/plugins/data/<plugin>-<marketplace>/`? Does it exist before the plugin writes?
  3. In a slash command file, is `${CLAUDE_PLUGIN_ROOT}` substituted? `${CLAUDE_PLUGIN_DATA}`? Are they in the
     environment of a Bash command Claude runs from that command?
  4. Do `SessionStart` hooks of a plugin run when the plugin is installed at project scope, and with what `cwd`?
  5. `commands/` or `skills/` for user-invoked commands: which do the current plugin docs recommend, and does
     `/review-gate:setup` show up for each?

- [ ] **Step 1: Build the scratch plugin.** Under `$TMPDIR/review-gate-spike/`: `.claude-plugin/marketplace.json`
  (marketplace `spike-local`, one plugin `spike-probe`, `source: "./"`), `.claude-plugin/plugin.json`
  (`spike-probe`, version `0.0.1`), `hooks/hooks.json` with `SessionStart` and `SubagentStart` both running
  `node "${CLAUDE_PLUGIN_ROOT}/probe.mjs" "${CLAUDE_PLUGIN_DATA}"`, `probe.mjs` appending one JSON line to
  `$TMPDIR/review-gate-spike/probe.log` with `{event, argv, env: CLAUDE_PLUGIN_ROOT, CLAUDE_PLUGIN_DATA,
  CLAUDE_PROJECT_DIR, CLAUDECODE, cwd}` (env names only those five; never dump the whole environment),
  `commands/where.md` whose body asks Claude to run
  `echo "root=${CLAUDE_PLUGIN_ROOT} data=${CLAUDE_PLUGIN_DATA}"; env | grep '^CLAUDE_PLUGIN'`, and
  `skills/where-skill/SKILL.md` with the same body.
- [ ] **Step 2: Owner installs it** (Claude asks; these are the owner's `/plugin` commands in a fresh session in a
  throwaway git repo under `$TMPDIR`): `/plugin marketplace add $TMPDIR/review-gate-spike`, then
  `/plugin install spike-probe@spike-local` at project scope, then restart the session.
- [ ] **Step 3: Collect.** Read `probe.log` after the session start and after one agent run; run
  `/spike-probe:where` and the skill; `ls ~/.claude/plugins/data/`. Check the docs for question 5 (claude-code-guide
  agent or the plugin docs).
- [ ] **Step 4: Write the findings** in the spike notes: one line per question, the Claude Code version (`claude
  --version`), and the decision for Tasks 6–7. Paths in the notes use `~`, not the owner's home path.
- [ ] **Step 5: Owner removes the scratch plugin and marketplace** (`/plugin uninstall spike-probe@spike-local`,
  `/plugin marketplace remove spike-local`); delete `$TMPDIR/review-gate-spike` and its data folder.
- [ ] **Step 6: Amend this plan** where the answers differ from the assumptions in Tasks 6–7 (Task 6 assumes: hooks
  get `CLAUDE_PLUGIN_DATA` in the environment; the command file gets `${CLAUDE_PLUGIN_ROOT}` substituted but maybe
  not `${CLAUDE_PLUGIN_DATA}`, so `setup.mjs` derives the data folder from its root). Stop and summarise for the
  owner.
- [ ] **Step 7: Commit** (when the owner asks): `docs: spike notes on plugin data and paths`.

### Task 2: Project skeleton, manifests and test runner

**Files:**
- Create: `package.json`, `.gitignore`, `LICENSE`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`,
  `.github/workflows/test.yml`, `scripts/test-repo.ts` (ported verbatim), `scripts/manifest.test.ts`
- Commit as is: `.claude/settings.json` (enables Superpowers for this repo; nothing personal)

**Interfaces:**
- Produces: `makeRepo()` / `makeBareRemote()` from `scripts/test-repo.ts` (as in the source); `npm test` runs
  `vitest run`.

- [ ] **Step 1: Ask the owner to approve `npm install --save-dev vitest`** (latest major; source used `^5.1.0`).
- [ ] **Step 2: Write `package.json`**: `"name": "review-gate"`, `"private": true`, `"type": "module"`,
  `"engines": {"node": ">=20.11"}`, `"scripts": {"test": "vitest run"}`, `"license": "MIT"`. Then run the approved
  install. `.gitignore`: `node_modules/`, `.claude/settings.local.json`.
- [ ] **Step 3: Write the failing test `scripts/manifest.test.ts`**:
  - `plugin.json` parses and has `name: "review-gate"`, a semver `version`, `license: "MIT"`, `author.name:
    "Kumar Subramaniam"`, `repository` ending `kumarsubramaniam-per/review-gate`;
  - `marketplace.json` parses, `name: "kumarsubramaniam-per"`, one plugin `review-gate` whose `version` equals
    `plugin.json`'s;
  - `LICENSE` starts `MIT License` and contains `Copyright (c) 2026 Kumar Subramaniam`.
- [ ] **Step 4: Run** `npm test` → FAIL (files missing).
- [ ] **Step 5: Write the manifests and LICENSE.** Version `0.1.0`. Marketplace plugin `source: "./"`.
- [ ] **Step 6: Run** `npm test` → PASS.
- [ ] **Step 7: CI** `.github/workflows/test.yml`: on `push` and `pull_request`, `ubuntu-latest`, Node 24,
  `npm ci`, `npm test`. No secrets.
- [ ] **Step 8: Commit** `chore: plugin skeleton, manifests, test runner`.

### Task 3: Settings (`config.mjs`)

**Files:**
- Create: `scripts/config.mjs`, `scripts/config.d.mts`, `scripts/config.test.ts`

**Interfaces:**
- Produces:
  - `DEFAULT_SETTINGS = { minEffort: "medium", blockOn: ["important", "pre_existing"], gateEveryone: true }`
  - `SETTINGS_FILE = ".claude/review-gate.json"`
  - `parseSettings(text: string | null): { ok: true, settings } | { ok: false, error: string }`: `null` (no file)
    → defaults; missing keys take defaults.
  - `readSettings(worktreeRoot: string): same result`; `error` starts with `.claude/review-gate.json: `.

- [ ] **Step 1: Write failing tests** for `parseSettings`: `null` → defaults; `{}` → defaults;
  `{"minEffort":"high"}` → `minEffort: "high"`, other defaults; `{"blockOn":[]}` ok; each of: unknown key
  (`{"color":1}` → error contains `unknown setting "color"`), `minEffort: "huge"`, `minEffort: 3`,
  `blockOn: "nit"`, `blockOn: ["severe"]`, `gateEveryone: "yes"`, invalid JSON, and (Review Focus 3) `null`, `[]`,
  `"x"` at top level and a leading byte-order mark → `ok: false`. `readSettings` on a temp folder without the file →
  defaults; with an invalid file → error starting with the file name.
- [ ] **Step 2: Run** `npx vitest run scripts/config.test.ts` → FAIL.
- [ ] **Step 3: Implement** in `scripts/config.mjs`. A BOM is an error (JSON.parse rejects it; do not strip it), so
  the message is the same everywhere. Duplicate `blockOn` entries are allowed.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `feat: per-project settings`.

### Task 4: Port the review verdict and the agent hooks

**Files:**
- Create: `scripts/verdict.mjs`, `scripts/state.mjs`, `scripts/on-agent-start.mjs`, `scripts/on-agent-stop.mjs`
  (+ `verdict.d.mts`, `state.d.mts`), tests `scripts/verdict.test.ts`, `scripts/state.test.ts`,
  `scripts/agent-hooks.test.ts`

**Interfaces:**
- Consumes: `readSettings` (Task 3).
- Produces:
  - `state.mjs`: as the source (`git`, `snapshot`, `defaultBranch`, `stateDir`, `readJson`, `writeJson`,
    `appendLog`, `pruneStartNotes`) plus `worktreeRoot(cwd): string` (`git rev-parse --show-toplevel`) and
    `RECORD_FORMAT = 1`.
  - `verdict.mjs`: `judgeReview({ start, now, effort, description, message, defaultBranch, settings })` where
    `settings` is `{ minEffort, blockOn }`; `isAcceptedEffort(effort, minEffort)`; `parseFindings`,
    `isPlainReview`, `REASON_TEXT` as the source. New reasons: `"bad-start-note"` (start note `format` ≠ 1) and
    `"settings-error"`. `low-effort` text: `"the review ran below the project's minimum effort"`;
    `blocking-findings` text: `"the review found issues the project's settings block on"`.

- [ ] **Step 1: Port the source tests** (`verdict.test.ts`, `state.test.ts`, `hooks.test.ts` →
  `agent-hooks.test.ts`) with paths changed to `scripts/`, and run them → FAIL (no modules).
- [ ] **Step 2: Port the modules** unchanged except as above → the ported tests PASS except where the new signature
  changes them (`judgeReview` calls gain `settings: DEFAULT_SETTINGS`).
- [ ] **Step 3: Write failing tests** for the new behaviour:
  - `writeJson` from two processes at once to the same file leaves valid JSON and no `*.tmp*` file behind; two
    concurrent temp names differ (test the name helper: `tempName(file)` contains `process.pid`).
  - `judgeReview`: `minEffort: "low"` passes a `low` review; `minEffort: "high"` refuses `medium` with
    `low-effort`; `blockOn: []` passes an `important` finding; `blockOn: ["nit"]` refuses a nits-only review with
    `blocking-findings`; a start note with `format: 2` or none → `bad-start-note` (checked right after
    `no-start-note`).
  - `on-agent-start` writes `format: 1` in the note.
  - `on-agent-stop` with an invalid `.claude/review-gate.json` in the reviewed worktree: no pass, log reason
    `settings-error`, system message contains `.claude/review-gate.json:`; with `{"minEffort":"high"}` a
    `/code-review medium` records no pass; pass records carry `format: 1`.
  - Review Focus 4: both hooks in a bare repo and in a repo with no commits exit 0 with empty stdout and stderr
    (for a non-review agent).
- [ ] **Step 4: Run** → FAIL. **Step 5: Implement**: `on-agent-stop` reads settings from `worktreeRoot(start.cwd)`;
  a settings error short-circuits to no-pass with `settings-error` and the error text in the system message (the
  log keeps the reason code only).
- [ ] **Step 6: Run** `npm test` → PASS. **Step 7: Commit** `feat: review verdict and agent hooks, with settings`.

### Task 5: Port the push check and the waiver

**Files:**
- Create: `scripts/push.mjs` (+ `push.d.mts`), `scripts/check-push.mjs`, `scripts/waive.mjs`, tests
  `scripts/push.test.ts`, `scripts/waive.test.ts`

**Interfaces:**
- Consumes: `state.mjs`, `REASON_TEXT` (Task 4), `readSettings` (Task 3).
- Produces: `isValidRecord(record, commit)` requires `format === 1`; `checkPush`, `parsePushLines`,
  `lastNoPassReason` as the source; `waiverCommand(dataDir: string | undefined): string` →
  `node "<dataDir>/current/scripts/waive.mjs" "<reason>"`, or with `<plugin data folder>` when `dataDir` is unset.
  `check-push.mjs` reads the data folder from `process.env.REVIEW_GATE_DATA` (set by the `pre-push` hook, Task 7).

- [ ] **Step 1: Port the source tests**; the pre-push integration tests install a test hook in the throwaway repo
  that runs `scripts/check-push.mjs` directly with `REVIEW_GATE_DATA` set to a temp folder (the real hook template
  is tested in Task 7). Run → FAIL.
- [ ] **Step 2: Port the modules**; messages name `/code-review` and `waiverCommand(...)` instead of the source's
  repo path. Run → PASS.
- [ ] **Step 3: Write failing tests:**
  - a record without `format` or with `format: 2` is not valid; the waiver replaces it;
  - `gateEveryone: false` in the pushed worktree: push without a record allowed when `CLAUDECODE` is unset, refused
    when `CLAUDECODE=1`; the log line says `outcome: "not-gated"` for the first;
  - an invalid settings file refuses the push even without `CLAUDECODE`, stderr names the file;
  - `waive.mjs` writes `format: 1` and its usage line uses `waiverCommand`.
- [ ] **Step 4: Run** → FAIL. **Step 5: Implement.** Settings are read from `process.cwd()`'s worktree root (git
  runs `pre-push` there). **Step 6: Run** `npm test` → PASS. **Step 7: Commit**
  `feat: push check and waiver, with format and gateEveryone`.

### Task 6: The data link (`paths.mjs`, `on-session-start.mjs`)

*Amended after the spike (docs/superpowers/spikes/2026-12-05-plugin-paths.md): the data folder always comes from
`CLAUDE_PLUGIN_DATA` (hooks) or `--data-dir` (setup); nothing is derived from the root's path.*

**Files:**
- Create: `scripts/paths.mjs` (+ `.d.mts`), `scripts/on-session-start.mjs`, `scripts/paths.test.ts`

**Interfaces:**
- Produces:
  - `linkCurrent(dataDir: string, pluginRoot: string): void`: creates `dataDir`, makes a symlink
    `current.tmp-<pid>-<random>` → `pluginRoot`, renames it over `current`. Throws on failure.
  - `on-session-start.mjs` reads `process.env.CLAUDE_PLUGIN_DATA` and `process.env.CLAUDE_PLUGIN_ROOT`.

- [ ] **Step 1: Write failing tests:** `linkCurrent` creates the folder and link; replaces a link to an older root; is idempotent; replaces a
  dangling link; leaves no `current.tmp-*`. `on-session-start.mjs` run with both env vars set links and prints
  nothing; with either variable unset or empty, or the data folder unwritable, exits 0 silently (Review Focus 4).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** If `current` exists as a real folder (not a link), leave it and
  do nothing (never delete what the plugin did not make). **Step 4: Run** → PASS. **Step 5: Commit**
  `feat: session-start link to the current plugin version`.

### Task 7: Setup, remove, the `pre-push` hook and the slash commands

**Files:**
- Create: `scripts/hook-file.mjs` (+ `.d.mts`), `scripts/setup.mjs`, `scripts/remove.mjs`,
  `skills/setup/SKILL.md`, `skills/remove/SKILL.md`, tests `scripts/setup.test.ts`,
  `scripts/hook-file.test.ts`

**Interfaces:**
- Consumes: `linkCurrent` (Task 6); `readSettings`, `DEFAULT_SETTINGS` (Task 3); `waiverCommand`
  (Task 5).
- Produces:
  - `MARKER = "# managed by review-gate"`
  - `prePushScript(dataDir: string): string`: `#!/bin/sh`, the marker, `REVIEW_GATE_DATA=<shell-quoted dataDir>`,
    the node check, the plugin-found check on `"$REVIEW_GATE_DATA/current/scripts/check-push.mjs"`, then
    `export REVIEW_GATE_DATA` and `exec node "…/check-push.mjs" "$@"`. Messages: `review gate: node not found on PATH;
    push refused (run git from a shell where node works)` and `review gate: review-gate plugin not found; install
    it, start a Claude Code session, or run /review-gate:remove`.
  - `shellQuote(s: string): string` (single quotes, `'` → `'\''`).
  - `hooksDir(cwd): { ok: true, dir } | { ok: false, error }`: refuses when `core.hooksPath` (`git config
    --get core.hooksPath`, which sees local, global and system) resolves outside the clone's git dir
    (`git rev-parse --absolute-git-dir`, or its common dir for worktrees); else `git rev-parse --git-path hooks`
    resolved against `cwd`.
  - `setup.mjs --data-dir <dir>` (required; refuses without it or with an empty value) and `remove.mjs [--purge]`: exit 0 on success, 1 with a one-line reason.

- [ ] **Step 1: Write failing tests** (throwaway repos; data folder is a temp folder passed as `--data-dir`;
  plugin root is this repo):
  - `shellQuote` round-trips `/a b/it's` through `sh -c 'printf %s '…`;
  - setup in a fresh repo writes an executable `pre-push` with the marker, creates `<data>/current`, prints the
    settings in force and the waiver command; running it twice is fine;
  - setup refuses without `--data-dir` or with `--data-dir ""`; refuses outside a git repo; refuses an existing `pre-push` without the marker and leaves it untouched;
    refuses `core.hooksPath=.githooks`; (Review Focus 5) accepts `core.hooksPath=.git/hooks` and the absolute form,
    writing there; refuses a global `core.hooksPath` (set via `GIT_CONFIG_GLOBAL` pointing at a temp file);
  - setup in a worktree writes into the common hooks folder;
  - setup with an invalid settings file still installs but prints the settings error;
  - the written hook, end to end with a bare remote: push refused without a record, allowed with one;
    (Review Focus 1) works when the data folder path contains a space and a `'`; (Review Focus 2) with `current`
    removed or dangling → exit 1 with exactly the "plugin not found" line; run the hook file directly with `sh`
    and `PATH` set to a temp folder holding only links to `git` (no `node`) → exit 1 with the "node not found" line;
  - remove deletes a marked hook, refuses an unmarked one, keeps `<git common dir>/review-gate/`, deletes it with
    `--purge`, prints the remaining uninstall steps (`/plugin uninstall review-gate@kumarsubramaniam-per`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** `setup.mjs` takes the data folder from `--data-dir` and the
  plugin root from `path.resolve(import.meta.dirname, "..")`.
- [ ] **Step 4: Write `skills/setup/SKILL.md` and `skills/remove/SKILL.md`**: frontmatter `name`, `description`,
  `disable-model-invocation: true` (the user runs these, not Claude on its own) and `allowed-tools` naming only that
  script (`Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs":*)`); body tells Claude to run
  `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}"` (remove:
  `node "${CLAUDE_PLUGIN_ROOT}/scripts/remove.mjs"`, adding `--purge` only if `$ARGUMENTS` asks for it) from the
  project root and show the output verbatim, without retrying or working around a refusal. Check the frontmatter
  field names against code.claude.com/docs/en/skills.
- [ ] **Step 5: Run** `npm test` → PASS. **Step 6: Commit** `feat: setup and remove commands, pre-push hook`.

### Task 8: `on-bash.mjs` and the hooks file

**Files:**
- Create: `scripts/on-bash.mjs`, `hooks/hooks.json`, tests `scripts/on-bash.test.ts`, `scripts/wiring.test.ts`

**Interfaces:**
- Produces: `shouldDeny(command: string): string | null` (exported from `on-bash.mjs` behind an
  `import.meta.main`-style guard: `process.argv[1] === fileURLToPath(import.meta.url)`), returning the reason.
  Deny output (exit 0):
  `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"…"}}`.

- [ ] **Step 1: Write failing tests.** Deny: `node ~/x/current/scripts/waive.mjs "r"`, `cd a && node ./waive.mjs r`,
  `git push --no-verify`, `git push origin feature --no-verify`, `git -C repo push --no-verify`. Allow: `git push`,
  `git push -n` (dry run), `git commit --no-verify`, `echo waive`, `cat scripts/waive.mjs`, `npm test`. Script:
  non-JSON stdin or no `tool_input.command` → exit 0, empty output; deny output parses and has the shape above.
  Wiring: `hooks/hooks.json` has `SessionStart`, `SubagentStart`, `SubagentStop`, `PreToolUse` (matcher `Bash`),
  each a `command` of the form `node "${CLAUDE_PLUGIN_ROOT}/scripts/<name>.mjs"` whose file exists; every
  `skills/*/SKILL.md` names a script that exists, and there is no `commands/` folder.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** Match `waive.mjs` only as an argument to `node`; match
  `--no-verify` only in a `git … push` segment (split on `&&`, `||`, `;`, `|`). The reason says the waiver and
  `--no-verify` are the owner's alone. **Step 4: Run** `npm test` → PASS. **Step 5: Commit**
  `feat: hooks file and the PreToolUse reminder`.

### Task 9: Docs and the manual end-to-end check

**Files:**
- Create: `README.md` (the nine sections in the design, in that order), `CHANGELOG.md`
- Modify: `CLAUDE.md` only if a rule turned out wrong (ask first)

- [ ] **Step 1: Write the README** from the design's section list. Every refusal message in the code appears in
  "Daily use" with what to do (check with `grep -rho "review gate: [^\"\`]*" scripts/*.mjs`). Limits include the
  four kept gaps and "last checked on Claude Code <version>". Removal follows the spike notes' last decision
  (remove per project first, then uninstall, then delete the data folder if still there; the "disable for me" /
  "uninstall for everyone" prompt); "How it works" says a local development install runs straight from the working
  copy.
- [ ] **Step 2: Write `CHANGELOG.md`**: `## 0.1.0 (unreleased)`, checked against Claude Code `2.1.337` (or the
  version used in Step 3).
- [ ] **Step 3: Manual check with the owner** (local marketplace = this repo): add the marketplace from the repo
  path, install, restart, run `/review-gate:setup` in a throwaway repo with a bare remote; push refused; run
  `/code-review medium` on a clean feature branch; pass recorded; push allowed; owner waiver from `!`; Claude asked
  to run the waiver is denied; `/review-gate:remove`; uninstall. Record the outcome and version in the CHANGELOG.
- [ ] **Step 4: Run** `npm test` → PASS. **Step 5: Commit** `docs: README and CHANGELOG`.
- [ ] **Step 6:** Per CLAUDE.md: `/code-review` at medium or higher on the clean branch; report each round's
  findings to the owner and wait before fixing. No push until the owner says so.
