# Changelog

All notable changes to this plugin are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each release names the Claude Code version it was checked against,
because the plugin relies on undocumented Claude Code internals (see the README's Limits).

## 0.1.0 (unreleased)

Checked against Claude Code 2.1.337 (automated tests; manual end-to-end check pending).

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
