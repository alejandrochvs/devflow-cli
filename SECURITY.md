# Security Policy

## Supported Versions

| Version | Supported          |
|---------|--------------------|
| 0.3.x   | :white_check_mark: |
| < 0.3   | :x:                |

## Reporting a Vulnerability

If you discover a security vulnerability, please report it responsibly:

1. **Do not** open a public issue
2. Email the maintainer or use [GitHub's private vulnerability reporting](https://github.com/alejandrochvs/devflow-cli/security/advisories/new)
3. Include a description of the vulnerability, steps to reproduce, and potential impact

You can expect an initial response within 72 hours. We will work with you to understand and address the issue before any public disclosure.

## Scope

devflow is a CLI tool that executes git and GitHub CLI commands on the user's behalf. Security considerations include:

- **Command injection** — git and gh are run with `execFileSync` and argument arrays, never through a shell, so branch names, tags, commit messages and file paths are passed literally. Paths follow `--`, and refs that look like options are ignored.
- **Plugins** — Plugins named in a repository's `package.json` or `.devflow/config.json` run code, so devflow loads them only after you trust that plugin list for that repository (asked once, in a terminal; stored in `~/.devflow/trusted-plugins.json`). Non-interactive runs never trust on their own.
- **Config values** — Reviewers, labels, scopes and types from `.devflow/config.json` must be plain names; other values are dropped with a warning.
- **Config file parsing** — `.devflow/config.json` is parsed as JSON. The `extends` field resolves npm packages or local files.
- **Network access** — The update notifier checks npm for newer versions. The `pr` and `merge` commands use the GitHub CLI.

devflow does not collect telemetry, send analytics, or access any services beyond npm (for update checks) and GitHub (via `gh` CLI).
