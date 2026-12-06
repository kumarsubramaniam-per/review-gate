# review-gate

A Claude Code plugin that refuses a `git push` until a local `/code-review` has passed on the commit you push.

It is also a small, commented example of how a Claude Code plugin is built: a manifest, a marketplace file, a hooks
file, hook scripts that read JSON input and write JSON output, plugin data, and two slash commands. See
[How it works](#8-how-it-works-for-people-learning-plugins).

MIT licence. macOS and Linux only.

## Contents

1. [What it does](#1-what-it-does)
2. [Requirements](#2-requirements)
3. [Install](#3-install)
4. [Per-project setup](#4-per-project-setup)
5. [Daily use](#5-daily-use)
6. [Settings](#6-settings)
7. [Removing it](#7-removing-it)
8. [How it works, for people learning plugins](#8-how-it-works-for-people-learning-plugins)
9. [Troubleshooting](#9-troubleshooting)

## 1. What it does

When you run Claude Code's built-in `/code-review` on a feature branch, the plugin watches the review finish. If the
review ran on a clean, committed tree and found nothing that blocks, the plugin writes a *pass record* for that
commit. When you then `git push`, a git `pre-push` hook checks that every commit you push at the tip of a branch or
tag has a pass record. If one is missing, the push is refused and the message says why.

The owner of the project can also *waive* a commit: a deliberate "push this anyway", with a reason that is logged.

The point is to catch problems on your machine before a review in CI (or a reviewer) finds them later.

Three things to know up front:

- **It catches a forgotten review, not a deliberate bypass.** `git push --no-verify`, deleting the hook, or writing
  a record by hand all get past it. It is a reminder with teeth, not security.
- **It relies on undocumented Claude Code internals.** It reads files and fields that Claude Code writes for its own
  use (listed in [Limits](#limits)). It was last checked on **Claude Code 2.1.337**. If a later version changes
  them, no pass is recorded and pushes are refused until the plugin is updated.
- **It fails closed.** Any error, missing file, unknown record format or invalid setting means no pass record and a
  refused push, with a one-line message saying why.

### Limits

- **Not a wall.** See above: anyone can skip it on purpose. Keeping direct pushes off your default branch is the job
  of your git host's branch protection, not this plugin.
- **Undocumented internals** (checked on Claude Code 2.1.337): the `SubagentStart` and `SubagentStop` hook input
  fields `agent_id`, `cwd`, `agent_transcript_path` and `last_assistant_message`; the files Claude Code writes next
  to an agent's transcript, `<transcript>.forked-skill.json` (`skillName`, `effort`) and `<transcript>.meta.json`
  (`description`, the command as typed); and the review's final message ending in a fenced `json` list of findings,
  each with a `severity` of `important`, `pre_existing` or `nit`. If any of these change, the review is not
  recognised or not read, no pass is recorded, and pushes are refused.
- **No pass without a known default branch.** The default branch is read from `origin/HEAD`. If git does not know
  it (for example, a repo that was never cloned from a remote, or whose remote was added by hand), no review records a
  pass, with the reason `git does not know the remote's default branch; run: git remote set-head origin --auto`. Run
  that command (it asks the remote), then review again. The plugin does not guess a name such as `main`.
- **Three known gaps, kept on purpose** (each fails closed):
  - Only a review typed exactly as `/code-review`, or `/code-review` plus one effort word (`/code-review high`),
    counts. Anything else (a pull request number, a branch, a path, extra flags) names another target and records no
    pass.
  - The review's findings block must be fenced as lowercase `json`; a block fenced `JSON` is not read.
  - A branch with no commits of its own, pushed from the default branch, has no pass record of its own unless a
    review ran on it: its tip is the default branch's commit, and a review on the default branch never records one.
    The push is refused; the waiver covers it. `/code-review` compares the branch against `origin/HEAD` (observed on
    Claude Code 2.1.337), so on such a branch it finds nothing of the branch's own to review.
- **The Bash reminder hook matches command text only.** It stops Claude from running the waiver or
  `git push --no-verify` in their plain forms, including git's shortened spellings of the option (`--no-verif`,
  `--no-v`, and a `--no-verify=…` form). The waiver reminder applies everywhere. The `--no-verify` reminder applies in
  projects set up with review-gate (where the `pre-push` hook is review-gate's), and also where the hook cannot tell,
  such as a repo whose git hooks folder (`core.hooksPath`) is outside the clone: there doubt leans to the reminder. In
  other repos there is no gate to skip, so it lets the command through. It misses other spellings, such as
  `sh -c '…'`, `$(…)`, `env git push --no-verify`, a command after a single `&` (for example
  `sleep 1 & git push --no-verify`), a shell alias, a script file, or `git -c core.hooksPath=… push` (which runs
  another hooks folder, so the gate's `pre-push` never runs). It does not look inside wrappers: `( … )`, a single `&`,
  or `env`, `sudo`, `command` and `time` in front of `git`. It judges the repo from the folder the hook runs in and
  from `-C <dir>` (several in order, and a leading `~`) and nothing else: `cd <dir> && git push --no-verify` and
  `--git-dir` or `--work-tree` targets are not followed. A `-C` folder given as a shell variable or substitution
  cannot be followed, so it is denied. It can also deny a harmless command that merely contains such a command as
  text, with words after it inside the quotes (for example `git commit -m "x; git push --no-verify now"`). The
  `pre-push` hook is the real check.
- **Settings come from the branch being pushed.** `.claude/review-gate.json` is read from the tree that was reviewed
  and is being pushed, so a branch can change its own settings (for example `"blockOn": []`) and then pass its own
  review. Look at changes to that file in pull requests.
  real check.
- **A pass record stands once written.** A later review of the same commit that finds blocking issues does not
  cancel it. This is deliberate: `/code-review`'s findings vary from run to run (seen in the manual check), so
  cancelling would make the same commit flip between pushable and not. To gate a commit again, delete its record,
  `<git common dir>/review-gate/passed/<commit>.json` (`git rev-parse --git-common-dir` prints the folder), or amend
  the commit.
- **Start notes are pruned after 7 days.** If a review agent is resumed after that and HEAD has moved meanwhile, the
  resumed review may be judged against the newer commit. Not observed; it relies on Claude Code firing
  `SubagentStart` again on resume.
- **One plugin version at a time per machine.** The `pre-push` hook runs the plugin through a single link (see
  [The `current` link](#the-current-link)). The last plugin version to start a Claude Code session wins that link.
  Records carry `"format": 1`, and a version that meets a format it does not know treats it as no record, so
  versions never misread each other's records; at worst a push is refused.
- **Records are local.** Pass records live in your clone's git folder and are never pushed. A teammate's review does
  not count for your push.

## 2. Requirements

- **macOS or Linux.** Windows is not supported.
- **Claude Code** with the built-in `/code-review` command.
- **git.**
- **Node.js 20.11 or newer, on the `PATH` that git hooks see.** That includes GUI git clients (an editor's git panel,
  a desktop git app). On macOS, apps started from the Dock often get a shorter `PATH` than your terminal, so a
  `node` installed through a version manager may be missing there. See
  [Troubleshooting](#9-troubleshooting).
- **A new Claude Code session after you install or update the plugin.** Starting a session is what points the
  plugin's `current` link at the installed version.

The plugin has no runtime dependencies: it uses Node's built-in modules only.

For contributors running the tests: Node 22.12 or newer (the test runner, vitest 5, needs it). CI uses Node 24.

```sh
npm ci
npm test
```

## 3. Install

In Claude Code:

```text
/plugin marketplace add kumarsubramaniam-per/review-gate
/plugin install review-gate@kumarsubramaniam-per
```

The first line adds this GitHub repository as a *marketplace* (a catalogue of plugins); it lists one plugin. The
second installs it. Claude Code asks for a scope:

- **User scope:** the plugin is enabled for you in every project on this machine. It is recorded in your own
  Claude Code settings.
- **Project scope:** the plugin is enabled for this project, for everyone who works on it. It is recorded in the
  project's `.claude/settings.json`, which you commit; teammates are offered the plugin when they open the project.

Then **start a new Claude Code session** (quit and start again). Do the same after every plugin update.

Installing the plugin does not gate any pushes yet. Each project opts in with `/review-gate:setup`.

## 4. Per-project setup

In Claude Code, in the project folder:

```text
/review-gate:setup
```

Claude runs one command (`node "<plugin folder>/scripts/setup.mjs" --data-dir "<plugin data folder>"`) and shows
its output. Setup:

- writes a `pre-push` hook into the clone's git hooks folder (worktrees share it, so once per clone is enough);
- points the plugin's `current` link at the installed version, in case no session has started since install;
- prints the settings in force and the exact waiver command for this machine.

A successful run prints something like:

```text
review gate: installed the pre-push hook at /home/you/projects/example/.git/hooks/pre-push
It runs /home/you/.claude/plugins/data/review-gate-kumarsubramaniam-per/current/scripts/check-push.mjs (now linked to /home/you/.claude/plugins/cache/kumarsubramaniam-per/review-gate/0.1.0).
Settings in force: minEffort medium, blockOn [important, pre_existing], gateEveryone true (from .claude/review-gate.json or the defaults)
Waiver (owner only): node "/home/you/.claude/plugins/data/review-gate-kumarsubramaniam-per/current/scripts/waive.mjs" "<reason>"
```

The hook lives in your clone only; it is not committed. **Each person who should be gated runs setup in their own
clone.** Running setup again is safe: it rewrites its own hook.

### What setup refuses to do

Setup never overwrites a hook it did not write. When it refuses, it exits with a message and Claude stops; nothing
is changed.

| Message | Meaning and what to do |
|---|---|
| `review gate: not inside a git worktree; run /review-gate:setup from the project folder` | Open Claude Code in the project folder and run it again. |
| `review gate: <folder>/pre-push is not a hook review-gate wrote (or is a symlink); left untouched` | The project already has a `pre-push` hook (yours, or a hook manager's). The message is followed by three lines to add at the end of that hook by hand, if you want the gate too. |
| `review gate: git's core.hooksPath (<value>) points outside this clone's git folder; not writing a hook there` | git is set (in this repo, your global config or the system config) to run hooks from a folder that may be shared with other repos, committed, or owned by a tool such as husky. Setup will not write there. The same three lines follow, to add by hand to the `pre-push` hook in that folder. |
| `review gate: could not read git's core.hooksPath setting` | `git config --get core.hooksPath` failed. Check your git config files. |
| `review gate: could not find the worktree's top folder` | git could not report the worktree's top folder. Run it from a normal checkout. |
| `review gate: not inside a git repository; run this from the project folder` | As the first row. |
| `review gate: could not install the hook (<code>)` | A file error, such as `EACCES` (no permission) on the hooks folder. Nothing was written. |
| `review gate: core.hooksPath uses ~user/, which setup cannot check; set it to an absolute path or unset it` | git's `core.hooksPath` starts with `~name/` (another user's home folder, as git reads it). Setup cannot work out that folder, so it cannot tell whether it is inside the clone. Set `core.hooksPath` to an absolute path (or `~/…` for your own home), or unset it. |
| `review gate: <data folder>/current is not a link the plugin made; move it away and run /review-gate:setup again` | The hook was written, but the plugin's data folder holds a `current` folder or file that the plugin did not make, and it never deletes what it did not make. Move it somewhere else, then run setup again. Until then, pushes may be refused with "review-gate plugin not found". |
| `review gate: installed the pre-push hook at <path>, but could not link the plugin (<error>); start a Claude Code session or re-run /review-gate:setup` | The hook is in place, but the plugin's `current` link could not be made in the data folder (the text in brackets is the first line of the error, such as `EACCES`). Until the link exists, pushes are refused with "review-gate plugin not found". Fix the cause, then start a Claude Code session (which makes the link) or run setup again. |
| `review gate: usage: setup.mjs --data-dir "<plugin data folder>" (run it through /review-gate:setup)` | The script was run by hand with the wrong arguments. Use `/review-gate:setup`. |

Only the two refusals that name a hook you may not touch (a `pre-push` that is not review-gate's, and a
`core.hooksPath` outside the clone) go on with `To add the gate by hand, put these lines at the end of <file> …`;
the other messages are one line. The lines look like this (setup prints them with your real path):

```sh
REVIEW_GATE_DATA='/home/you/.claude/plugins/data/review-gate-kumarsubramaniam-per'
export REVIEW_GATE_DATA
exec node "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" "$@"
```

They must go at the end of the hook, and the hook must not read its standard input before them: git passes the
pushed refs there.

If the settings file is invalid, setup still installs the hook and prints
`Settings error: .claude/review-gate.json: <problem>; fix or remove .claude/review-gate.json (pushes are refused until then)`.

## 5. Daily use

### Review, then push

On a feature branch, with everything committed (untracked files count as changes too):

```text
/code-review medium
```

When the review finishes, the plugin shows one line:

```text
review gate: pass recorded for 1a2b3c4
```

Then push as usual, from Claude Code, a terminal or a git app:

```sh
git push -u origin feature/add-search
```

Only the commit at the tip of each pushed branch or tag needs a record; the review covers the branch below it.
Deleting a remote branch needs no record. An annotated tag counts as the commit it points to.

If you commit again after the review, the new commit needs its own review (or a waiver).

### After a review: the messages

These appear in Claude Code when a `/code-review` finishes. Other agents are ignored silently.

`review gate: no pass for 1a2b3c4: <reason>`, where the reason is one of:

| Reason | What to do |
|---|---|
| `the gate did not see the review start` | The plugin was not active when the review started (for example, installed mid-session). Start a new session and review again. |
| `the gate's start note has a format it does not know (from another plugin version)` | Two plugin versions are live. Start a new session so one version is in use, and review again. |
| `the working tree was not clean when the review started` | Commit or stash your changes (and deal with untracked files), then review again. |
| `the working tree was not clean when the review finished` | Something changed files during the review. Commit or stash, then review again. |
| `the checked-out commit changed while the review ran` | You committed or switched commits during the review. Review again. |
| `the review ran on the default branch` | Reviews on the default branch never pass. Create a feature branch and review there. |
| `the review ran on a detached HEAD` | Check out a branch and review again. |
| `git does not know the remote's default branch; run: git remote set-head origin --auto` | git has no `origin/HEAD`, so the gate cannot tell a feature branch from the default branch. Run that command (it needs the remote to be reachable), then review again. |
| `the review ran below the project's minimum effort` | Review again at the project's `minEffort` or higher, e.g. `/code-review high`. |
| `the review's effort level could not be read` | Claude Code did not record a known effort. Give one explicitly, e.g. `/code-review medium`. If it keeps happening, Claude Code's internals may have changed (see [Limits](#limits)). |
| `the review was launched with a target or extra arguments (only /code-review [effort] counts)` | Run `/code-review` with at most one effort word and nothing else. |
| `the review ended without a findings list` | The review did not end with its `json` findings block (it may have been stopped). Review again. |
| `the review's findings list could not be read` | The findings block was cut off or not in the expected shape. Review again. |
| `the review found issues the project's settings block on` | Fix the findings, commit, and review again. Which severities block is set by `blockOn` (see [Settings](#6-settings)). |

Other messages after a review:

| Message | What to do |
|---|---|
| `review gate: no pass for 1a2b3c4: .claude/review-gate.json: <problem>; fix or remove .claude/review-gate.json` | The settings file is invalid (see [Settings errors](#settings-errors)). Fix it, commit, and review again. |
| `review gate: could not record the review (not in a git repository)` | The review ran outside a git repository. Run it from the project folder. |
| `review gate: could not record the review (<error>)` | A git or file error. The text in brackets is the first line of the error. Fix it and review again. |

### When a push is refused

The usual refusal lists each commit without a record and the last review's reason, if there was one:

```text
review gate: push refused.
  1a2b3c4 (refs/heads/feature/add-search): no pass record; last review: the working tree was not clean when the review started
Run /code-review (medium or higher) on a clean, committed branch, or have the owner waive this commit: node "/home/you/.claude/plugins/data/review-gate-kumarsubramaniam-per/current/scripts/waive.mjs" "<reason>"
```

The `last review:` part uses the reasons listed under "After a review", plus `the project's .claude/review-gate.json is invalid`
(see [Settings errors](#settings-errors)). It is left out when no review of that commit was logged.

A commit whose review record no longer meets the project's settings (see [Settings](#6-settings)) is listed as:

```text
  1a2b3c4 (refs/heads/feature/add-search): pass record does not meet the current settings (.claude/review-gate.json)
```

The review was recorded under laxer settings: for example at `medium` before `minEffort` was raised to `high`, or
with a `pre_existing` finding before `blockOn` included `pre_existing`. Review again under the current settings, or
use the waiver.

What to do: fix whatever the reason says, run `/code-review` again, and push. Or, if you are the owner and decide
the commit should go anyway, use the waiver (below).

Other refusals:

| Message | What to do |
|---|---|
| `review gate: push refused: .claude/review-gate.json: <problem>; fix or remove .claude/review-gate.json` | The settings file is invalid. This refuses every push from the clone, even with `gateEveryone: false`, because the project's intent is unknown. Fix the file (see [Settings errors](#settings-errors)). |
| `review gate: push refused: <error>` | Something unexpected, such as a git error or input from git the gate does not understand. The text is the first line of the error. |
| `review gate: node not found on PATH; push refused (run git from a shell where node works)` | The program running `git push` cannot find `node`. Push from a terminal where `node --version` works, or see [Troubleshooting](#9-troubleshooting) for git apps. |
| `review gate: review-gate plugin not found; install it, start a Claude Code session, or run /review-gate:remove` | The project's hook cannot find the plugin (the `current` link is missing or points at a folder that is gone). Install the plugin and start a Claude Code session; or, if you no longer want the gate here, run `/review-gate:remove`. |

### The waiver (owner only)

The waiver lets the current commit (`HEAD`) be pushed without a passing review. It is for the project's owner to run
**themselves**, in a terminal or as a `!` command in Claude Code (which runs a shell command you type, not Claude):

```sh
node "$HOME/.claude/plugins/data/review-gate-kumarsubramaniam-per/current/scripts/waive.mjs" "docs-only change"
```

Setup and every push refusal print this command with the real path for your machine.

- It waives the commit you have checked out, so check out the branch you want to push first.
- The working tree must be clean.
- The reason is required. It is written to the gate's log, so keep it short and free of secrets.
- If the commit already has a pass record that a push would accept (under the current settings), it changes nothing.
  A review record that the current settings no longer accept is replaced by the waiver.

If Claude tries to run the waiver (anywhere), or `git push --no-verify` (in a project set up with review-gate, or
where that cannot be told; see [Limits](#limits)), the plugin denies the command and tells Claude:
`review gate: the waiver and git push --no-verify are for the owner to run themselves (for example as a ! command); ask the owner instead.`
Claude should then ask you. (This is a reminder, not a wall; see [Limits](#limits).)

Waiver messages:

| Message | What to do |
|---|---|
| `review gate: waived 1a2b3c4 on feature/add-search` | Done; push. (On a detached `HEAD` it says `on a detached HEAD`.) |
| `review gate: 1a2b3c4 already has a pass record (review); nothing to waive` | Nothing to do; push. |
| `review gate: give a reason: node "…/waive.mjs" "<reason>"` | Add a reason in quotes after the command. |
| `review gate: run this inside the repository (or one of its worktrees) on the commit to waive` | `cd` into the project first. |
| `review gate: commit or stash your changes first; a waiver covers one committed state` | Commit or stash (untracked files count), then waive. |
| `review gate: could not record the waiver (<error>)` | A file error in the gate's records folder. The text in brackets says which. |

An optional shell alias saves typing. Put it in your shell's startup file (`~/.zshrc` or `~/.bashrc`):

```sh
alias review-waive='node "$HOME/.claude/plugins/data/review-gate-kumarsubramaniam-per/current/scripts/waive.mjs"'
```

Then: `review-waive "docs-only change"`. Claude Code's `!` commands may not load your aliases; if `review-waive` is
not found there, use the full command.

## 6. Settings

A project can change three settings in `.claude/review-gate.json` at the top of the repository. The file is optional;
without it the defaults apply. An example:

```json
{
  "minEffort": "high",
  "blockOn": ["important"],
  "gateEveryone": true
}
```

| Setting | Values | Default | Effect |
|---|---|---|---|
| `minEffort` | `"low"`, `"medium"`, `"high"`, `"xhigh"`, `"max"` | `"medium"` | The lowest `/code-review` effort that can record a pass. |
| `blockOn` | a list of `"important"`, `"pre_existing"`, `"nit"` (may be empty) | `["important", "pre_existing"]` | Any finding with one of these severities stops a pass. With `[]`, any review that finishes with a readable findings list passes. |
| `gateEveryone` | `true`, `false` | `true` | `true`: every push from a clone with the hook is gated, whoever or whatever runs `git push`. `false`: only pushes run from Claude Code are gated (Claude Code sets `CLAUDECODE=1` for the commands it runs); pushes from your own terminal or git app go through. |

The settings are read from the top folder of the worktree: the one being reviewed when a review finishes, and the
one being pushed from when you push.

**Review records are checked again at push time.** A review's pass record keeps its effort and finding counts, and
a push checks them against the settings in force then: a review below the current `minEffort`, or with any finding
of a severity now in `blockOn`, no longer counts, and the push is refused (`pass record does not meet the current
settings`). A record with its effort or counts missing or unreadable does not count either. The owner's waiver is
not affected.

**Commit this file.** These are the team's rules for the project, not one person's preferences, so everyone who
pushes should see the same ones. (This differs on purpose from the convention in Anthropic's plugin guides of a
personal, git-ignored `.claude/<plugin>.local.md` file.)

### Settings errors

Unknown keys, wrong types and unknown values are errors, not ignored. While the file is invalid, reviews record no
pass and every push is refused. Each error names the file and the problem:

| Problem | Fix |
|---|---|
| `not valid JSON (a byte-order mark at the start also counts as invalid)` | Fix the JSON syntax; save the file as UTF-8 without a byte-order mark. |
| `must be a JSON object, like {} or {"minEffort": "high"}` | The file must hold one object in `{ }`. |
| `"minEffort" must be one of: low, medium, high, xhigh, max` | Use one of those words, in quotes. |
| `"blockOn" must be a list of: important, pre_existing, nit` | Use a list in `[ ]`, even for one value. |
| `"blockOn" may only contain: important, pre_existing, nit` | Remove or correct the unknown value. |
| `"gateEveryone" must be true or false` | Use `true` or `false` without quotes. |
| `unknown setting "<name>" (allowed: minEffort, blockOn, gateEveryone)` | Remove the key or fix its spelling. |
| `could not be read (<code>)` | The path exists but cannot be read, e.g. `EISDIR` (a folder with that name) or `EACCES` (no permission). |

## 7. Removing it

Do the steps in this order. The order matters: if the plugin goes first, each project's hook is left behind and
refuses every push (with "review-gate plugin not found"), or keeps gating it if the data folder survived.

1. **In each project that uses it**, in Claude Code:

   ```text
   /review-gate:remove
   ```

   Claude runs `node "<plugin folder>/scripts/remove.mjs" --data-dir "<plugin data folder>"` (plus `--purge` if you
   asked for it) and shows its output. This deletes the `pre-push` hook if review-gate wrote it, and keeps the gate's
   records. To delete the records too
   (`<git common dir>/review-gate/`: pass records, start notes and the log), add `--purge`:

   ```text
   /review-gate:remove --purge
   ```

   It never touches a hook it did not write. Its messages:

   | Message | Meaning and what to do |
   |---|---|
   | `review gate: removed the pre-push hook at <path>` | Done. |
   | `review gate: no pre-push hook at <path>; nothing to remove there` | Nothing was installed in this clone; fine. |
   | `review gate: deleted the gate's records at <path>` | With `--purge`: the records folder is gone. |
   | `review gate: no records at <path>; nothing to delete there` | With `--purge`: this clone had no records folder; fine. |
   | `review gate: <path> is not a hook review-gate wrote (or is a symlink); left untouched (take the gate's lines out of it by hand)` | If you added the gate's three lines to your own hook, take them out yourself. |
   | `review gate: git's core.hooksPath (<value>) points outside this clone's git folder; not writing a hook there` | Same check as setup. Setup never wrote a hook there; if you added the gate's lines to a hook in that folder by hand, take them out by hand. |
   | `review gate: could not read git's core.hooksPath setting` | `git config --get core.hooksPath` failed. Check your git config files. |
   | `review gate: core.hooksPath uses ~user/, which setup cannot check; set it to an absolute path or unset it` | Same check as setup: set `core.hooksPath` to an absolute path, or unset it, then run remove again. |
   | `review gate: could not find the worktree's top folder` | git could not report the worktree's top folder. Run it from a normal checkout. |
   | `review gate: not inside a git worktree; run /review-gate:remove from the project folder` | Open Claude Code in the project folder and run it again. |
   | `review gate: could not remove (<code>)` | A file error, such as `EACCES` (no permission). |
   | `review gate: usage: remove.mjs [--data-dir "<plugin data folder>"] [--purge] (run it through /review-gate:remove)` | The script was run by hand with the wrong arguments. Use `/review-gate:remove`. |

   After a successful run it lists the next steps, the ones below, naming this machine's data folder in the last.

2. **Uninstall the plugin:**

   ```text
   /plugin uninstall review-gate@kumarsubramaniam-per
   ```

   For a project-scope install, Claude Code asks whether to **disable it for you** (a personal setting; the plugin
   stays installed for the project and your teammates) or **uninstall it for everyone** (removes it from the
   project's shared `.claude/settings.json`, which you then commit).

3. **Remove the marketplace**, if you added it only for this plugin:

   ```text
   /plugin marketplace remove kumarsubramaniam-per
   ```

4. **Delete the plugin's data folder if it is still there:**

   ```sh
   rm -rf ~/.claude/plugins/data/review-gate-kumarsubramaniam-per
   ```

   Claude Code's documentation says uninstalling deletes this folder, but it has been seen to stay. It holds the
   `current` link; while that link still points at a copy of the plugin, any project that still has the hook keeps
   being gated.

### Emergency exits

If you need to push right now and none of the above is possible:

- `git push --no-verify` skips all `pre-push` hooks for that one push.
- Delete the project's hook file: `rm "$(git rev-parse --git-path hooks)/pre-push"` (only if that hook is review-gate's;
  its second line is `# managed by review-gate`).

## 8. How it works, for people learning plugins

Anthropic's plugin documentation is at <https://code.claude.com/docs/en/plugins>. The official `plugin-dev` plugin
(in Anthropic's official plugin marketplace) has guides for each part of a plugin. This section shows how those parts
fit together in one small, real plugin.

### The files

```text
.claude-plugin/plugin.json        the manifest: name, version, description, author, licence
.claude-plugin/marketplace.json   makes this repository its own marketplace, listing one plugin (source "./")
hooks/hooks.json                  the four Claude Code hooks and the script each one runs
skills/setup/SKILL.md             /review-gate:setup
skills/remove/SKILL.md            /review-gate:remove
scripts/*.mjs                     the plain JavaScript the hooks and skills run (Node built-ins only)
scripts/*.test.ts                 offline tests (vitest), next to the code they test
```

**Manifest.** `.claude-plugin/plugin.json` names the plugin and its version. Claude Code finds the hooks and skills
by their standard folder names, so the manifest does not list them.

**Marketplace.** A marketplace is a catalogue that lists plugins and where to get them. This repository is its own
marketplace: `.claude-plugin/marketplace.json` is named `kumarsubramaniam-per` and lists one plugin whose `source`
is `./`, the repository itself. That is why the install line is `review-gate@kumarsubramaniam-per`.

### Hooks: input on stdin, output on stdout

`hooks/hooks.json` tells Claude Code which command to run on which event:

| Event | Script | What it does |
|---|---|---|
| `SessionStart` | `on-session-start.mjs` | Points the `current` link at this plugin version. Prints nothing. |
| `SubagentStart` | `on-agent-start.mjs` | Writes a *start note* for every agent: the folder it runs in, its commit, branch, and whether the tree is clean. Prints nothing. |
| `SubagentStop` | `on-agent-stop.mjs` | If the agent was a `/code-review`, judges it and writes a pass record on a pass. Shows one line to the user. |
| `PreToolUse`, matcher `Bash` | `on-bash.mjs` | Denies a Bash command that runs the waiver, or `git push --no-verify` (or a shortened spelling such as `--no-verif`) in a project whose `pre-push` hook is review-gate's or where that cannot be told (see [Limits](#limits)). Prints nothing for any other command. |

Each entry looks like this:

```json
{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/on-agent-stop.mjs\"" }
```

Claude Code runs the command and writes the event's details to its standard input as JSON. For `SubagentStop`, the
fields this plugin reads look like this (values made up):

```json
{
  "agent_id": "a1b2c3",
  "cwd": "/home/you/projects/example",
  "agent_transcript_path": "/home/you/.claude/projects/example/agent-a1b2c3.jsonl",
  "last_assistant_message": "…the review's final message, ending in a ```json findings block…"
}
```

A hook answers by printing JSON to its standard output. `on-agent-stop.mjs` prints a `systemMessage`, which Claude
Code shows to the user:

```json
{ "systemMessage": "review gate: pass recorded for 1a2b3c4" }
```

`on-bash.mjs` gets the command Claude wants to run in `tool_input.command` and the folder it runs in in `cwd`, and
denies it with:

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "deny",
    "permissionDecisionReason": "review gate: the waiver and git push --no-verify are for the owner to run themselves (for example as a ! command); ask the owner instead."
  }
}
```

These hooks run in **every** session where the plugin is enabled, in any folder, including projects that never ran
setup. So every hook script always exits 0, says nothing about agents or commands that are not its business, and
treats bad input as "nothing to do". A side effect: in a repository that never ran setup, a `/code-review` still
prints its `review gate: …` line, and start notes, pass records and log lines are still written in that repository's
git folder. This is harmless: nothing reads them until the project has the `pre-push` hook.

Two small habits worth copying: hook scripts write their output with `fs.writeSync`, because `process.exit` right
after an asynchronous write to a pipe can lose the output; and they never print file content or review text.

### `${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_DATA}`

| | `${CLAUDE_PLUGIN_ROOT}` | `${CLAUDE_PLUGIN_DATA}` |
|---|---|---|
| What | The installed version's folder. Changes with every version. | One folder per plugin, kept across updates: `~/.claude/plugins/data/review-gate-kumarsubramaniam-per/` |
| In `hooks.json` commands | Filled in | Filled in |
| In a hook's environment | Yes (`CLAUDE_PLUGIN_ROOT`) | Yes (`CLAUDE_PLUGIN_DATA`) |
| In skill text | Filled in before Claude reads it | Filled in before Claude reads it |
| In Bash commands Claude runs | No | No |

That last row is why the setup and remove skills pass the data folder on the command line, already filled in:
`node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs" --data-dir "${CLAUDE_PLUGIN_DATA}"`.

The root's path shape also differs by install kind: from GitHub it is a copy under `~/.claude/plugins/cache/`; from
a **local development install** (a marketplace added from a folder path, e.g.
`/plugin marketplace add ~/code/review-gate`) it is that folder itself. So a local install runs straight from your
working copy: edits to the scripts take effect on their next run, and the `current` link points at your working
copy. Nothing in the plugin works out one folder from the other's path.

### Skills as slash commands

A plugin's skills appear as `/<plugin>:<skill>`, so `skills/setup/SKILL.md` is `/review-gate:setup`. Both skills set
`disable-model-invocation: true` in their front matter, so only you can start them; Claude cannot decide to run them
on its own. Their `allowed-tools` line pre-approves only their own script, and the skill text
tells Claude to show the output and stop if the script refuses, never to work around it.

### The `current` link

Git hooks have no Claude Code environment, and the plugin's folder moves with every version. So the project's
`pre-push` hook calls a fixed path inside the data folder:

```text
~/.claude/plugins/data/review-gate-kumarsubramaniam-per/current -> <the installed version's folder>
```

Every session start replaces that link (atomically, by renaming a new link over the old one), so after an update
the hooks use the new version from the next session on. If several versions are live, the last session to start
wins. If the plugin is removed and the link is gone or dangling, the hook refuses the push.

The `pre-push` hook setup writes is a short `sh` script:

```sh
#!/bin/sh
# managed by review-gate
REVIEW_GATE_DATA='/home/you/.claude/plugins/data/review-gate-kumarsubramaniam-per'
if ! command -v node >/dev/null 2>&1; then
  echo "review gate: node not found on PATH; push refused (run git from a shell where node works)" >&2
  exit 1
fi
if [ ! -f "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" ]; then
  echo "review gate: review-gate plugin not found; install it, start a Claude Code session, or run /review-gate:remove" >&2
  exit 1
fi
export REVIEW_GATE_DATA
exec node "$REVIEW_GATE_DATA/current/scripts/check-push.mjs" "$@"
```

The second line is the marker that setup and remove use to recognise their own hook.

### One review, traced

You are on `feature/add-search`, everything committed, and you type `/code-review medium`.

1. Claude Code starts the review as an agent. `SubagentStart` runs `on-agent-start.mjs`, which writes
   `<git common dir>/review-gate/starts/<agent id>.json`: format, the folder it ran in, commit, branch, clean or not.
2. The review finishes. `SubagentStop` runs `on-agent-stop.mjs`. It reads `<transcript>.forked-skill.json` to see
   that this agent was `code-review` and at which effort; any other agent's start note is deleted and the script
   stops there.
3. It reads `.claude/review-gate.json`, the start note, the current git state, `<transcript>.meta.json` (the command
   as typed) and the findings block at the end of `last_assistant_message`. `verdict.mjs` checks them in order and
   the first failed check gives the reason.
4. On a pass it writes `<git common dir>/review-gate/passed/<commit>.json` (`"kind": "review"`). Either way it
   appends one line to `log.jsonl` and prints the `systemMessage`.

The records folder is inside the git folder, so it is never committed, and worktrees of one repository share it.

### One push, traced

You run `git push -u origin feature/add-search`.

1. git runs `.git/hooks/pre-push` with the remote's name and URL as arguments, and one line per ref on standard input.
2. The hook checks for `node` and the `current` link, then runs `check-push.mjs`.
3. `check-push.mjs` reads the settings (an invalid file refuses), skips the check if `gateEveryone` is `false` and the
   push is not from Claude Code, then looks for `passed/<commit>.json` for the tip of each pushed ref. A record
   counts only if its `format` is `1`, its `kind` is `review` or `waiver`, and its `commit` matches; a review
   record must also meet the current `minEffort` and `blockOn` (see [Settings](#6-settings)).
4. All found: exit 0 and git pushes. Any missing: it prints the refusal, exits 1, and git stops the push.

### What the log holds

`<git common dir>/review-gate/log.jsonl` holds one JSON line per review, push and waiver: time, ids, commits, branch
names, efforts, finding counts, reason codes and the owner's waiver reason. Never review text, code or file content.
Start notes also keep the folder path the agent ran in, which is needed to check the tree again when the review
finishes.

## 9. Troubleshooting

**No `review gate:` line appears after a review.** The plugin may not be enabled in this session (start a new one),
or the review may not have been recognised. Look at the last lines of the log:

```sh
tail -n 5 "$(git rev-parse --git-common-dir)/review-gate/log.jsonl"
```

A `"event":"review"` line with a `reason` tells you what happened (the codes match the reasons in
[Daily use](#5-daily-use)). No line at all after a finished review usually means Claude Code no longer writes what
the plugin reads; check `claude --version` against the version in the [CHANGELOG](CHANGELOG.md).

**`node not found on PATH` from a git app, while pushing from a terminal works.** The app does not see the `PATH` your
terminal has. Start the app from a terminal where `node` works through its own command-line launcher, if it has one
(many editors do), set the app's `PATH` in its settings if it offers that, or make `node` available in a folder
every app sees, such as `/usr/local/bin`.

**`review-gate plugin not found` after an install or update.** Start a new Claude Code session; that creates the
`current` link. Running `/review-gate:setup` again also creates it.

**Pushes are still gated after uninstalling.** The project still has its hook, and the data folder's `current` link
still points at a copy of the plugin. Follow [Removing it](#7-removing-it): run `/review-gate:remove` first (reinstall
the plugin briefly if needed, or delete the hook file by hand), then delete the data folder.

**A pushed tag is refused.** A tag needs a pass record for the commit it points to. If that commit was reviewed on a
feature branch (for example, it was fast-forwarded into the default branch), it already has one. Otherwise check the
commit out and have the owner waive it.

**Which version of Claude Code was this checked against?** Each release in the [CHANGELOG](CHANGELOG.md) names the
Claude Code version it was checked against.
