# Changelog



## [1.9.0] - 2026-12-02

### Features

- apply Pebble brand to VitePress site (#34)

### Bug Fixes

- refuse plugin links that leave the package from nested node_modules
- stage picked files as literal names, not pathspecs
- refuse plugins with symlinks that leave the package
- print a refused plugin's path without control characters
- keep config names with emoji, spaces and &; pass labels to gh after --
- resolve revisions without --end-of-options
- show only a semver plugin version in the trust prompt
- refuse plugins when git tracks node_modules; hash whole plugin packages
- create issues of a type without a label with no label
- keep option-like branch names and revisions away from git
- bind plugin trust to the checkout and the resolved packages
- accept managed-user reviewer logins with an underscore
- keep issue types without labelColor; drop --end-of-options
- print the update banner to stderr and accept only semver
- run git and gh without a shell
- drop config values that are not plain names
- load repo plugins only after the user trusts them
- fix mobile hero layout overflow and hero card label (#35)
- fix demo tape sequences and add real tape execution to CI (#33)

### Documentation

- say that plugins need an untracked node_modules
- say that linked workspace plugins are not loaded

### Tests

- check git's argv before the message in the branch-name test

### Chores

- pin GitHub Actions to commit SHAs
- stop tracking node_modules
- migrate docs deployment from GitHub Pages to Vercel\n\nRefs: #31 (#32)
- fix release-publish skill: npm publish is automated via publish.yml
- add release-publish Claude Code skill

### Other

- Merge pull request #36 from alejandrochvs/sec/plugin-trust-and-exec

## [1.8.0] - 2026-04-27

### Features

- generate Claude Code wrapper skill via init/update (#27)

### Bug Fixes

- build before integration tests, exclude from unit test run (#29)

### Chores

- update changelog

### Other

- fix: CLI audit — security, reliability, tests, docs, and CI improvements (#28)

## [Unreleased]

### Features

- **init / update** — Generate a Claude Code wrapper skill at `.claude/skills/devflow-usage/SKILL.md` alongside `.devflow/AI_INSTRUCTIONS.md`. The skill surfaces devflow rules in Claude's available-skills list; AI_INSTRUCTIONS.md remains the canonical agent-agnostic reference for Cursor, Copilot, and other tools. Both files stay in sync via `devflow update`.

### Bug Fixes

- **pr** — Gracefully handle merged and closed PRs: merged branch prompts to create a new PR; closed branch offers reopen-and-update or create-new. `--yes` auto-creates in both cases.

### Documentation

- Add `docs/commands/issues.md` (previously missing)
- Add `issues` to VitePress sidebar
- Add Escape back-navigation tip to README
- Sync AI_INSTRUCTIONS.md Quick Reference with CLAUDE.md (add `issues`, `issues --work`)
- Bump `.devflow/version.json` to 1.7.0

## [1.7.0] - 2026-02-11

### Documentation

- Add comprehensive guide for release workflows (manual and automated)

### Chore

- Update devflow configuration and version tracking

## [1.6.1] - 2026-02-11

### Bug Fixes

- create PR instead of pushing directly to main (#19)
- allow CI to push generated GIFs to main (#18)
- add placeholder GIFs for docs build

### Performance

- run GIF generation in parallel (#17)

### Chores

- improve tape timing and simplify full-feature workflow (#21)
- update demo GIFs (#20)
- release v1.6.0 (#16)
- add pre-push hook to block direct main pushes (#15)

### Other

- Add comprehensive testing infrastructure (#14)

## [1.6.0] - 2026-02-03

### Features

- Add comprehensive testing infrastructure (#14)
  - Unit test coverage with Vitest and @vitest/coverage-v8
  - Integration testing with isolated git fixtures
  - Demo tape files for all 25 commands
  - CI validation for tape files and demo coverage

### Bug Fixes

- Add placeholder GIFs for docs build

### Chores

- Add pre-push hook to block direct main pushes (#15)
- Update AI instructions to require PR workflow

## [1.5.0] - 2026-02-03

### Features

- Improve GitHub Projects setup and add test plan from acceptance criteria (#12)

## [1.4.0] - 2026-01-28

### Other

- feat: Implement escape key for back navigation (#10)

## [1.3.2] - 2026-01-25

### Documentation

- strengthen issue-first workflow in AI instructions

## [1.3.1] - 2026-01-25

### Documentation

- update CLAUDE.md with issues command
- add documentation and tests for issues command

## [1.3.0] - 2026-01-25

### Features

- add GitHub Projects v2 integration with devflow issues command

### Documentation

- add stats badges to homepage
- add stats badges and sponsor links

### Chores

- track devflow version metadata

## [1.2.0] - 2026-01-25

### Features

- add update command with version tracking

## [1.1.0] - 2026-01-25

### Other

- Add non-interactive flags to all commands for AI agents (#1)

## [1.0.0] - 2026-01-25

### Other

- feat[UNTRACKED]!: move config to .devflow/config.json and improve init flow

## [0.6.0] - 2026-01-23

### Features

- **comments** — Added `--resolved` and `--unresolved` flags for filtering comment threads
- **comments** — Switched to GitHub GraphQL API for accurate thread resolution status
- **roadmap** — Added GitLab full support plan (git host abstraction + `glab` CLI integration)

### Fixes

- **docs** — Removed release trigger from docs workflow to avoid GitHub Pages environment protection errors

## [0.5.0] - 2026-01-23

### Features

- **comments** — New command to show PR reviews and inline comments with diff context (`devflow comments` / `devflow cm`)
- **Documentation site** — VitePress-powered docs at devflow.alejandrochaves.dev with landing page, command reference, and configuration guide
- **Roadmap** — Public roadmap page with planned ticket provider integrations (GitHub, Jira, Linear, GitLab, Azure DevOps, Shortcut, Trello, Notion)

## [0.3.0] - 2025-01-23

### Features

- **undo** — New command to soft-reset the last commit (`devflow undo`)
- **fixup** — New command to create fixup commits targeting previous commits (`devflow fixup`)
- **merge** — New command to merge PRs via GitHub CLI with squash/merge/rebase (`devflow merge`)
- **test-plan** — New command to define and manage test steps per branch (`devflow test-plan`)
- **Command aliases** — Single-letter shortcuts for all core commands (b, c, p, a, u, f, m, s, tp)
- **Branch protection** — Warns when committing directly to main/master/develop/production
- **Shareable configs** — `extends` field in `.devflow/config.json` for npm packages or relative paths
- **Monorepo awareness** — Auto-discovers workspace packages as scopes (npm, pnpm, lerna, nx, turborepo)
- **Update notifier** — Checks npm every 24h and shows notification when newer version available
- **Pre-push hook** — Optional lint + typecheck hook in `devflow init` wizard
- **Test plan in PR** — Stored test plan steps auto-populate the PR body

### Improvements

- Added unit tests with vitest (config, git utils, commit format, scope inference)
- Added MIT LICENSE
- Added GitHub Actions CI (Node 18/20/22)
- Added open source governance files (CONTRIBUTING, CODE_OF_CONDUCT, SECURITY)

## [0.2.0] - 2025-01-22

### Features

- **status** — New command showing branch context, commits, and PR info
- **amend** — New command to re-edit last commit with pre-filled prompts
- **cleanup** — New command to delete merged/gone local branches
- **changelog** — New command to generate changelog from conventional commits
- **doctor** — New command to verify devflow dependencies and setup
- **completions** — Shell completion scripts for bash and zsh
- **Scope inference from paths** — Auto-suggest scope based on staged file glob patterns
- **Configurable commit format** — `commitFormat` field in config with placeholders
- **PR template config** — Customizable sections and reviewer defaults
- **Config validation** — Warns on unknown fields and missing required properties
- **Colored output** — ANSI colors without external dependencies
- **--dry-run flag** — Preview mode for all modifying commands
- **CI workflow generator** — Optional GitHub Actions setup in `devflow init`

## [0.1.1] - 2025-01-21

### Fixes

- Published README to npm

## [0.1.0] - 2025-01-21

### Features

- **branch** — Interactive branch creation with type/ticket/description format
- **commit** — Interactive conventional commit with file staging and scope selection
- **pr** — PR creation with auto-filled template, labels, and assignee
- **init** — Project setup wizard (scopes, checklist, commitlint, husky)
