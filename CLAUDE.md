# CLAUDE.md — review-gate

A public Claude Code plugin (MIT) that refuses a `git push` until a local `/code-review` has passed on the commit.
It is also a teaching example for people learning plugins: keep the code plain, readable and commented.

- **Source of truth:** `docs/superpowers/specs/2026-12-05-review-gate-plugin-design.md`. The gate's logic is ported
  from `../story-search/tools/review-gate/` (read it; don't change that repo from here).
- **Workflow:** Superpowers: brainstorm → design approval → plan → test-driven development → review. Name each skill
  as you use it. Work one task at a time; stop and summarize when a milestone is done.
- **Ask before installing any package.** The plugin itself has no runtime dependencies (Node built-ins only);
  vitest is the only dev dependency.
- **Fail closed.** Any error or unexpected input means no pass record and a refused push, with a message saying why.
- **Tests:** every logic change ships with offline vitest tests next to the code. Git behaviour is tested in
  throwaway repos under the OS temp folder, never this repo's `.git`. Fixing a bug means adding a test that fails
  without the fix. If a test exposes a bug, report it before changing behaviour.
- **Privacy:** logs and records hold ids, commits, branch names, folder paths, efforts, counts, reason codes and the
  owner's waiver reason only; never review text, code or file content. Never print secrets.
- **Generic:** nothing specific to any one project or person in code, messages or examples (made-up neutral
  examples only). The one exception is the plugin's own published install address (marketplace
  `kumarsubramaniam-per`, plugin id `review-gate@kumarsubramaniam-per`), which install and removal messages must name.
- **Before any push or PR:** run `/code-review` at medium or higher on a clean, committed branch; push only when it
  finds nothing above nit. Explain each round's findings to the owner and wait for the go-ahead before fixing.
- **Docs:** keep the README accurate (requirements, install, setup, settings, removal, how it works, limits) and add
  a CHANGELOG entry naming the Claude Code version each release was checked against.
- Commit or push only when asked; never push to `main` directly.
