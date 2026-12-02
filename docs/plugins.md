# Plugins

Extend devflow with custom commands via the plugin system.

## Discovery

Plugins are automatically discovered from:

1. **npm packages** — any dependency matching `devflow-plugin-*` or `@scope/devflow-plugin-*`
2. **Config** — explicit list in `.devflow/config.json`:

```json
{
  "plugins": ["devflow-plugin-jira", "@myorg/devflow-plugin-deploy"]
}
```

## Config-Based Loading

When listed in the `plugins` array, devflow resolves each plugin from the repository's `node_modules` and loads it at startup. Entries must be npm package names; paths are ignored.

## Trust

Plugin names come from files in the repository you are working in, and loading a plugin runs its code. devflow therefore loads nothing until you have trusted the repository's plugin list:

- The first time devflow runs in a terminal in a repository that lists plugins, it shows each plugin with its version and location and asks whether to trust them. The answer is stored in `~/.devflow/trusted-plugins.json`.
- The answer covers this checkout (its path, root commit and `origin` URL) and, in order, what each plugin resolves to: its directory, the `name` and `version` in its `package.json`, and its entry file and that file's SHA-256. If any of these changes (a plugin is added, removed, updated or edited, or a different repository is cloned at the same path), devflow asks again.
- A plugin whose package directory or entry file resolves outside the repository's `node_modules` is never loaded. That includes symlinks made by `npm link` and workspace packages that `node_modules` links to from elsewhere in the repository (for example `packages/`); install such a plugin as a package instead.
- Plugins are not loaded while git tracks any file under a `node_modules` directory (or a `node_modules` entry itself, such as a symlink): checking out a branch overwrites ignored files with tracked ones, which would swap the trusted code. Untrack them with `git rm -r --cached <path>/node_modules`.
- Trust covers every file of each plugin's package (not its own nested `node_modules`), so any change inside a trusted plugin asks again. A plugin with a symlink anywhere in its package, its nested `node_modules` included, that resolves outside that package (for example to a file in the repository, which a checkout can change) is never loaded.
- Non-interactive runs (no terminal, or `CI` set) never trust plugins on their own: untrusted plugins are skipped with a warning. Run devflow once in a terminal to approve them.
- `devflow completions` never loads plugins.

Dependencies installed next to a plugin (hoisted into `node_modules`) are not covered by its hash.

## Writing a Plugin

A plugin is an npm package that exports a `register` function:

```typescript
import { Command } from "commander";

export function register(program: Command): void {
  program
    .command("deploy")
    .description("Deploy the current branch")
    .action(() => {
      // your logic here
    });
}
```

Plugins receive the Commander `program` instance and can add commands, options, or hooks.

### Plugin Structure

A typical plugin package looks like:

```
devflow-plugin-deploy/
├── package.json
├── src/
│   └── index.ts
└── dist/
    └── index.js
```

### package.json

```json
{
  "name": "devflow-plugin-deploy",
  "main": "dist/index.js",
  "keywords": ["devflow-plugin"],
  "peerDependencies": {
    "commander": "^13.0.0"
  }
}
```

### Tips

- Use the `devflow-plugin` keyword in your package.json for discoverability
- Plugins should handle their own dependencies
- Use `peerDependencies` for `commander` to avoid version conflicts
- Plugins can add multiple commands in a single `register` call
