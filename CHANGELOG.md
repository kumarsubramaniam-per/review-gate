# Changelog

All notable changes to this plugin are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each release names the Claude Code version it was checked against,
because the plugin relies on undocumented Claude Code internals (see the README's Limits).

## 0.1.0 (unreleased)

Checked against Claude Code 2.1.337 on macOS: automated tests, plus a manual end-to-end check (2026-12-05) with
the plugin installed from a local folder at project scope. Seen working: setup; a push refused without a pass
record; real `/code-review medium` runs judged and logged as no pass (blocking findings, counts only); the owner's
waiver and the push after it; `/review-gate:remove --purge`; uninstall (the data folder and its `current` link
stayed behind, as the README warns). Not seen live: a real review recording a pass (each run found new important
issues in the sample code), and the `PreToolUse` deny (Claude declined to run the waiver and `--no-verify` on its
own, so the hook was never reached; both are covered by tests).

### Changed after code review (2026-12-05)

- No pass is recorded when git does not know the remote's default branch (`origin/HEAD` missing); the reason says to
  run `git remote set-head origin --auto`. The plugin no longer assumes `main`.
- A push re-checks each review record against the current `minEffort` and `blockOn`; a record made under laxer
  settings, or with its effort or counts missing, no longer counts (`pass record does not meet the current
  settings`). The owner's waiver is unaffected, and it replaces such a record.
- `/review-gate:setup` refuses when the data folder's `current` is not a link the plugin made (it is never deleted).
- The Bash reminder also catches git's shortened spellings of `--no-verify` (`--no-verif`, `--no-v`) and
  `--no-verify=…`.
- Setup and remove refuse a `core.hooksPath` of the form `~user/`, which they cannot check.
- `/review-gate:remove` treats an empty `--data-dir` as not given.
- The branch name is read from the full ref (`refs/heads/…`), so a tag with the same name as the branch (git then
  prints `heads/main`) can no longer hide a review of the default branch.
- The clean-tree check spells out `--untracked-files=normal --ignore-submodules=none`, so git config
  (`status.showUntrackedFiles=no`, `diff.ignoreSubmodules`) can no longer hide stray files from it.
- The default branch is read from the full ref `refs/remotes/origin/HEAD`, so a local branch named `origin/main` no
  longer turns it into `remotes/origin/main`; a ref outside `refs/remotes/origin/` counts as unknown.
- The Bash reminder skips the value of `--config-env` when it looks for the git subcommand.
- README Limits now say what the Bash reminder does not follow (wrappers such as `( … )`, `&`, `env`, `sudo`,
  `command`, `time`; `cd <dir> && …`; `--git-dir` and `--work-tree`) and that a branch can change its own
  `.claude/review-gate.json`, so changes to that file deserve a look in pull requests.
- A pass record stands once written, even if a later review of the same commit fails; documented as deliberate in the
  README's Limits, with how to gate a commit again.
- Start notes pruned after 7 days and a review resumed after that: documented as a known gap in the README's Limits.
- The Bash reminder follows `git -C <dir>` (several in order, and a leading `~`) to the repo the push runs in; a `-C`
  folder it cannot follow (a shell variable or substitution) is denied.
- The Bash reminder skips the value after `--git-dir`, `--work-tree` and `--namespace` when finding git's
  subcommand, so `git --git-dir .git push --no-verify` is caught. `git -c core.hooksPath=… push` is listed in the
  README's Limits as a bypass it does not catch.

### Added

- A git `pre-push` check that refuses a push unless the commit at the tip of every pushed ref has a pass record: a
  passing local `/code-review` or the owner's waiver. Errors and unknown input refuse the push (fail closed).
- Claude Code hooks: `SessionStart` keeps the data folder's `current` link pointing at the installed version;
  `SubagentStart` and `SubagentStop` record a pass when a `/code-review` on a clean, committed feature branch finds
  nothing that blocks; `PreToolUse` (Bash) denies Claude's plain attempts to run the waiver (anywhere) or
  `git push --no-verify` (in a project set up with review-gate).
- `/review-gate:setup` and `/review-gate:remove` (with `--purge`): install and remove the project's `pre-push` hook,
  never touching a hook the plugin did not write, and refusing when `core.hooksPath` points outside the clone.
- The owner's waiver (`waive.mjs`), with a required reason that is logged.
- Per-project settings in `.claude/review-gate.json`: `minEffort`, `blockOn`, `gateEveryone`.
- Records and start notes carry `"format": 1`; other formats are treated as no record.
- Offline vitest tests, and a CI workflow that runs them on Linux with Node 24.
