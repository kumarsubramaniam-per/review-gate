# review-gate plugin: design

*2026-12-05. Status: approved by the owner on 2026-12-05. Source: the local review gate in
`../story-search/tools/review-gate/` (merged in story-search PR #14, commit 8f277a9), and its design
`../story-search/docs/superpowers/specs/2026-12-05-review-gate-design.md`, which this document builds on.*

## Intent

Package story-search's local review gate as a public Claude Code plugin, `review-gate`, in its own repo, so the owner
can use it in other projects and anyone can install it.

The gate refuses a `git push` unless the commit at each pushed tip has a pass record: a local `/code-review` (Claude
Code's built-in review) that ran on a clean, committed tree and found nothing that blocks; or the owner's waiver. The
point is a green CI review on every push, because the local review catches what would otherwise be found (and paid
for) in CI.

**Audience:** anyone learning and exploring Claude Code plugins. The plugin is a teaching example as much as a tool:
someone who installs it should be able to read it and learn how a plugin is built (manifest, hooks file, hook input
and output, a plugin running its own scripts, plugin data, slash commands).

## Goals

- Install from GitHub as its own marketplace:
  `/plugin marketplace add kumarsubramaniam-per/review-gate`, then `/plugin install review-gate@kumarsubramaniam-per`.
- Same behaviour as the story-search gate by default (below), with three per-project settings.
- One command per project to turn the push gate on (`/review-gate:setup`) and one to turn it off
  (`/review-gate:remove`).
- Readable, commented plain JavaScript; a README that explains how it works, its requirements, its limits and how to
  remove it.
- MIT licence, copyright Kumar Subramaniam.

## Non-goals

- Stopping a deliberate bypass (`git push --no-verify`, another `core.hooksPath`, hand-written records, editing
  Claude Code's files). Same as the source gate: it catches a forgotten review.
- Replacing CI review, or running a review itself (rejected in the source design: a paid review on every push).
- **Windows** (owner's decision, 2026-12-05): the first release supports macOS and Linux only; the README says so
  and CI runs on Linux. Windows needs another link mechanism (symlinks need Developer Mode or admin rights there) and
  can come later if people ask.
- Supporting agents other than Claude Code, or review commands other than the built-in `/code-review`.
- Moving story-search onto the plugin. That is separate work, after the plugin works: install it there, then remove
  `tools/review-gate/` and its hooks from story-search's `.claude/settings.json` in their own PR.
- Personal (git-ignored) settings. The settings are the project's rules, shared by everyone who pushes.

## Anti-goals

- **Failing open.** Any error, missing file, unknown format or invalid setting means no pass record and a refused
  push, with a message that says why and what to do.
- **Locking people out without a way back.** The waiver and the documented emergency exits always work; removal is
  one command plus `/plugin uninstall`.
- **Overwriting a project's own git hooks.** Setup never replaces a `pre-push` hook it did not write.
- **Leaking content.** Logs and records hold ids, commits, branch names, efforts, counts, reason codes and the owner's
  waiver reason only; never review text, code or file content.
- **Runtime dependencies.** The plugin runs on Node built-ins only; users install nothing but the plugin.

## Constraints and facts

- **Plugin layout** (checked against installed plugins and the official `plugin-dev` plugin's guides):
  `.claude-plugin/plugin.json` (manifest), `.claude-plugin/marketplace.json` (makes the repo its own marketplace),
  `hooks/hooks.json` (Claude Code hooks; commands reference `${CLAUDE_PLUGIN_ROOT}`), `commands/` (slash commands,
  shown as `/review-gate:<name>`).
- **`${CLAUDE_PLUGIN_ROOT}`** is the installed version's folder, e.g.
  `~/.claude/plugins/cache/<marketplace>/review-gate/<version>/`; it changes with every version.
- **`${CLAUDE_PLUGIN_DATA}`** is one folder per plugin, shared by all projects, that survives updates:
  `~/.claude/plugins/data/review-gate-kumarsubramaniam-per/` (observed naming: `<plugin>-<marketplace>`).
  *To verify in the first task:* that hook commands receive it (as `${CLAUDE_PLUGIN_DATA}` in `hooks.json` and/or as
  an environment variable).
- **Claude Code internals the gate relies on** (undocumented; verified on Claude Code 2.1.337): the `SubagentStart`
  / `SubagentStop` hook input fields (`agent_id`, `cwd`, `agent_transcript_path`, `last_assistant_message`); the
  sidecar files `<transcript minus .jsonl>.forked-skill.json` (`skillName`, `effort`) and `.meta.json`
  (`description`, the command as launched, e.g. `/code-review medium`); and the review's final message ending with a
  fenced `json` findings array whose items have `severity` in `important`, `pre_existing`, `nit`. If any of these
  change, no pass is recorded and pushes are refused (fail closed). The README says so plainly and names the version
  last checked.
- **Plugins cannot ship permission rules** (none found in the manifest format). The "Claude must not run the waiver
  or `--no-verify`" reminder becomes a plugin `PreToolUse` hook instead (below).
- Node (on the PATH that git hooks see) and git are required. Tests use vitest as a **dev** dependency only.

## Approaches considered (for the one new problem)

The new problem: git needs a `pre-push` file in each project, but the plugin's scripts live in a folder whose path
changes with every version.

- **A. Copy the scripts into each project.** Self-contained, but each project keeps its own copy, updates mean
  re-running setup everywhere, and the plugin is reduced to an installer. Rejected.
- **B. A hook file that looks the plugin up in `~/.claude/plugins/installed_plugins.json`.** Always current, but
  reads a second undocumented Claude Code file. Rejected.
- **C. A fixed link in the plugin's data folder (chosen by the owner).** At every Claude Code session start, a plugin
  hook points `${CLAUDE_PLUGIN_DATA}/current` at `${CLAUDE_PLUGIN_ROOT}`. Each project's `pre-push` hook calls the
  fixed path `<data folder>/current/scripts/check-push.mjs`. No extra internal file; after an update the link moves at
  the next session start; if the plugin is removed the link is missing and pushes are refused with
  "review-gate plugin not found; install it, start a Claude Code session, or run /review-gate:remove".

## Design

### Behaviour (unchanged from the source gate unless noted)

- **Pass record** for a commit: written by the `SubagentStop` hook when an agent that Claude Code marks as
  `code-review` finishes, and only if: a start note exists for that agent; the tree was clean at start and at stop
  (untracked files count) and `HEAD` did not move; the branch was named and was not the default branch; the effort is
  at least `minEffort`; the command was `/code-review` with at most one effort word; and the findings list is readable
  and contains no severity listed in `blockOn`.
- **Push check** (`pre-push`): every pushed tip (annotated tags resolve to their commit; deletions are skipped) needs
  a valid record (`kind` `review` or `waiver`, `commit` equal to the tip). Where it is pushed does not matter.
- **Waiver:** the owner waives the current `HEAD` (clean tree, non-empty reason; logged); it replaces an invalid
  record and leaves a valid one alone.
- **State:** `<git common dir>/review-gate/` (`starts/`, `passed/`, `log.jsonl`), shared by worktrees.
- Every source fix from story-search's three review rounds and final review is kept (closing fence must start a
  line; start note written once per agent; `--no-optional-locks`; no `--path-format`; synchronous writes before
  exit; unknown effort has its own reason; one-line errors).

### Per-project settings: `.claude/review-gate.json` (new)

Optional and committed. With no file, the defaults apply.

| Setting | Values | Default | Effect |
|---|---|---|---|
| `minEffort` | `low`, `medium`, `high`, `xhigh`, `max` | `medium` | lowest review effort that can record a pass |
| `blockOn` | array of `important`, `pre_existing`, `nit` (may be empty) | `["important", "pre_existing"]` | findings that stop a pass |
| `gateEveryone` | `true`, `false` | `true` | `true`: every push from the clone is gated. `false`: only pushes made from Claude Code (`CLAUDECODE=1` in the environment) |

- Read from the root of the working tree being reviewed (at review stop) or pushed from (at push).
- Unknown keys, wrong types or unknown values are a **settings error**: the review records no pass and the push is
  refused, both naming the file and the problem.
- The README explains why this file is committed, unlike the `plugin-dev` guide's personal `.claude/<plugin>.local.md`
  convention: these are the team's rules, not a person's preferences.

### Claude Code hooks (`hooks/hooks.json`)

| Event | Script | Does |
|---|---|---|
| `SessionStart` | `on-session-start.mjs` | points `${CLAUDE_PLUGIN_DATA}/current` at `${CLAUDE_PLUGIN_ROOT}` (create the folder; replace the link atomically); prints nothing |
| `SubagentStart` | `on-agent-start.mjs` | as in the source: start note per agent, written once |
| `SubagentStop` | `on-agent-stop.mjs` | as in the source, plus the settings (`minEffort`, `blockOn`) |
| `PreToolUse` (matcher `Bash`) | `on-bash.mjs` | denies a command that runs the waiver script or `git push` with `--no-verify`, with a reason telling Claude these are the owner's alone. A reminder, not a wall (command-text matching is exactly what failed as an enforcement layer in the source's first version) |

All four always exit 0 except the deny decision, which uses Claude Code's documented `PreToolUse` deny output. They
stay silent for unrelated agents and commands, because they run in every session where the plugin is enabled,
including projects that never ran setup.

### Slash commands

- **`/review-gate:setup`**: Claude runs `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs"` in the project. It:
  - refuses outside a git repo;
  - finds the hooks folder with `git rev-parse --git-path hooks` (handles worktrees);
  - **refuses if `core.hooksPath` is set** at any level (local, global or system) and points outside this clone's
    `.git` folder: such a folder may be shared by every repo on the machine (a global setting), committed and pushed
    to teammates (it would carry this person's absolute data-folder path), or owned by another tool (husky). The
    message explains how to call the gate's hook from the existing setup by hand. *(Designer's call, from the builder
    check.)*
  - refuses if a `pre-push` file exists there that it did not write (recognised by a marker line,
    `# managed by review-gate`), and explains how to chain it by hand;
  - writes the `pre-push` hook (below), executable;
  - makes sure the data link exists (in case no session start has run since install);
  - prints what it did, the settings in force, and the waiver command for this machine.
- **`/review-gate:remove`**: removes the `pre-push` hook only if it carries the marker; keeps
  `<git common dir>/review-gate/` unless asked to delete it (`--purge`); prints the remaining uninstall steps.

### The project's `pre-push` hook (written by setup)

A short `sh` script with the marker line. It:
1. refuses with `review gate: node not found on PATH …` if `node` is missing;
2. refuses with `review gate: review-gate plugin not found …` if `<absolute data folder>/current/scripts/check-push.mjs`
   does not exist;
3. otherwise runs it with git's arguments and stdin.

The data folder's absolute path is written in at setup time (git hooks have no Claude Code environment).

### Plugin versions side by side

The `current` link is one per machine, and several plugin versions can be live at once (sessions started before and
after an update, project-scope installs at different versions, a local development copy). The rule is simple: **the
last session start wins**. To make that safe, every record and start note carries `"format": 1`; readers accept only
formats they know and treat anything else as no record (fail closed), so a newer version's records never confuse an
older one, and the format can change later without silent misreads. *(Designer's call, from the builder check.)*

### Waiver command

Owner only, run in a terminal or as a `!` command in Claude Code:
`node "$HOME/.claude/plugins/data/review-gate-kumarsubramaniam-per/current/scripts/waive.mjs" "<reason>"`.
Refusal messages print the exact command for the machine. The README suggests an optional shell alias.

### Repository layout

```
review-gate/
  .claude-plugin/plugin.json        # name, version, description, author, license MIT, repository, keywords
  .claude-plugin/marketplace.json   # marketplace "kumarsubramaniam-per" listing this repo as the plugin
  hooks/hooks.json
  commands/setup.md, commands/remove.md
  scripts/                          # verdict.mjs, push.mjs, state.mjs, config.mjs, on-*.mjs, check-push.mjs,
                                    # waive.mjs, setup.mjs, remove.mjs (+ .d.mts types), *.test.ts, test-repo.ts
  README.md, CHANGELOG.md, LICENSE
  CLAUDE.md                         # house rules for working on this repo
  package.json                      # private; devDependency vitest only; "test": "vitest run"
  .github/workflows/test.yml        # npm test on pushes and pull requests (offline, free)
  docs/superpowers/                 # this design, the plan
```

### README (sections agreed with the owner)

1. What it does, with the limits up front (catches a forgotten review, not a bypass; relies on undocumented Claude
   Code files, last checked on 2.1.337; fails closed).
2. Requirements: Claude Code with the built-in `/code-review`; Node on the PATH git hooks see (GUI git clients
   included); git; a Claude Code session started after install or update (refreshes the link).
3. Install: marketplace add, install, scopes (user vs project) and what each means; reload.
4. Per-project setup: `/review-gate:setup`, and what it refuses to do.
5. Daily use: review, push, every refusal reason and what to do, the waiver.
6. Settings: the file, the three settings, defaults, why it is committed.
7. Removing it: `/review-gate:remove` per project (and `--purge`), `/plugin uninstall`, removing the marketplace,
   deleting the data folder; emergency exits (`git push --no-verify`, deleting the hook file).
8. How it works, for learners: manifest, marketplace, hooks file, hook input and output, `${CLAUDE_PLUGIN_ROOT}` vs
   `${CLAUDE_PLUGIN_DATA}`, slash commands, one review and one push traced end to end; pointer to the official
   `plugin-dev` plugin.
9. Troubleshooting; CHANGELOG with the Claude Code version each release was checked against.

### Tests

Ported from the source (all offline, throwaway repos, never the repo's own `.git`), plus: settings validation and
each setting's effect; `gateEveryone: false` with and without `CLAUDECODE`; the session-start link (create, replace,
idempotent); setup (writes the hook, refuses an existing foreign hook, respects `core.hooksPath`, works in a
worktree); remove (only its own hook; `--purge`); the `pre-push` hook's "plugin not found" and "node not found"
paths; `on-bash.mjs` deny and allow cases; `hooks.json` and the manifests parse and point at scripts that exist.

## Known gaps carried over from the source (not fixed there by the owner's choice)

The owner chose not to fix these in story-search. Listed so the plugin's plan can decide deliberately:
a shared temp file name in `writeJson`; the default branch assumed to be `main` when `origin/HEAD` is missing; exact
matching of the recorded command and a lowercase `json` fence; a new branch pushed from the default branch with no
new commits is refused (needs a waiver).

Added after the plugin's code review (2026-12-05), also kept by the owner's choice and documented in the README's
limits:
- A pass record stands once written; a later failing review of the same commit does not cancel it. Deliberate:
  `/code-review` findings vary between runs (seen in the manual check), so cancelling would make the same commit flip
  between pushable and not. To re-gate a commit, delete `<git common dir>/review-gate/passed/<commit>.json` or amend.
- The Bash reminder does not follow wrappers (`( … )`, a single `&`, `env`/`sudo`/`command`/`time`), nor `cd <dir> &&`
  or `--git-dir`/`--work-tree` targets; it judges the repo from the hook's folder and `-C` only. Documented in the
  README's limits.
- Settings are read from the tree being reviewed and pushed, so a branch can change its own
  `.claude/review-gate.json` (for example `"blockOn": []`). Owners should look at changes to that file in pull requests.
- Start notes are pruned after 7 days; if a review agent is resumed after that and HEAD has moved, the resumed review
  may be judged against the newer commit (not observed; relies on Claude Code firing `SubagentStart` on resume).

## Left to the builder

File names inside `scripts/`; message wording; whether `commands/` or `skills/` hosts the two commands (whichever
Claude Code's current plugin docs recommend); the exact `PreToolUse` deny output; the CHANGELOG format; how the first
task's spike (a scratch plugin installed from a local marketplace) verifies that `${CLAUDE_PLUGIN_DATA}` reaches hook
scripts, and how `setup.mjs`, run by Claude from a slash command, learns the data folder's path (substitution in the
command file if supported; otherwise derived from `${CLAUDE_PLUGIN_ROOT}`'s marketplace segment, with a test).
