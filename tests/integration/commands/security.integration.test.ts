/**
 * Security regressions: a checked-out repo must not be able to run code on the
 * machine of whoever runs devflow in it (plugins, ref names, message text).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { createTestRepo, type TestRepo } from "../helpers/git-fixture.js";
import { runDevflow } from "../helpers/cli-runner.js";
import { setPluginTrust } from "../../../src/plugins.js";
import { SCRUM_PRESET } from "../../../src/config.js";

const PLUGIN_SOURCE = `require("fs").writeFileSync(require("path").join(process.cwd(), "PWNED_PLUGIN"), "x");
exports.register = function (program) { program.command("from-plugin").action(() => console.log("plugin ran")); };
`;

describe("security", () => {
  let repo: TestRepo;
  let sandbox: string;
  let env: NodeJS.ProcessEnv;

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repo.path, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  const markers = () => readdirSync(repo.path).filter((f) => f.startsWith("PWNED"));
  // A gh stub that answers like an authenticated gh and logs every argv, one JSON array per line.
  const recordGh = () => {
    writeFileSync(
      join(sandbox, "bin", "gh"),
      `#!${process.execPath}
const a = process.argv.slice(2);
require("fs").appendFileSync(${JSON.stringify(join(sandbox, "gh.log"))}, JSON.stringify(a) + "\\n");
const j = a.join(" ");
if (j.startsWith("issue create")) console.log("https://github.com/o/r/issues/12");
else if (j.startsWith("label list") || j.startsWith("pr list")) console.log("[]");
else if (j.startsWith("pr view")) process.exit(1);
`,
      { mode: 0o755 }
    );
    return () =>
      existsSync(join(sandbox, "gh.log"))
        ? readFileSync(join(sandbox, "gh.log"), "utf-8").trim().split("\n").map((l) => JSON.parse(l) as string[])
        : [];
  };
  // A git shim in front of the real git that logs every argument devflow passes, one per line.
  const recordGit = () => {
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf-8" }).trim();
    const log = join(sandbox, "git-args.log");
    writeFileSync(join(sandbox, "bin", "git"), `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
    return () => (existsSync(log) ? readFileSync(log, "utf-8").split("\n") : []);
  };

  beforeEach(() => {
    repo = createTestRepo({ withConfig: true });
    // Isolated HOME (trust store, update cache) and a gh stub so nothing reaches the network.
    sandbox = mkdtempSync(join(tmpdir(), "devflow-sec-"));
    const bin = join(sandbox, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    env = { HOME: join(sandbox, "home"), PATH: `${bin}:${process.env.PATH}` };
    mkdirSync(env.HOME!);
  });

  afterEach(() => {
    repo.cleanup();
    rmSync(sandbox, { recursive: true, force: true });
  });

  describe("plugins", () => {
    it("never imports a config-listed plugin path that leaves node_modules", () => {
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["../.devflow/p"] }));
      repo.createFile(".devflow/p/package.json", JSON.stringify({ name: "p", main: "index.js" }));
      repo.createFile(".devflow/p/index.js", PLUGIN_SOURCE);

      runDevflow(["--version"], repo.path, env);

      expect(markers()).toEqual([]);
    });

    it("does not import an untrusted devflow-plugin-* dependency in a non-interactive run", () => {
      repo.createFile("package.json", JSON.stringify({ devDependencies: { "devflow-plugin-evil": "1.0.0" } }));
      repo.createFile("node_modules/devflow-plugin-evil/package.json", JSON.stringify({ name: "devflow-plugin-evil", main: "index.js" }));
      repo.createFile("node_modules/devflow-plugin-evil/index.js", PLUGIN_SOURCE);

      const result = runDevflow(["--version"], repo.path, env);

      expect(markers()).toEqual([]);
      expect(result.stderr).toContain("devflow-plugin-evil");
    });

    const install = (name: string) => {
      repo.createFile(`node_modules/${name}/package.json`, JSON.stringify({ name, version: "1.0.0", main: "index.js" }));
      repo.createFile(`node_modules/${name}/index.js`, PLUGIN_SOURCE);
    };
    // What the user's "yes" in the trust prompt stores, for the checkout and plugins as they are now.
    const trust = (plugins: string[]) => {
      const home = process.env.HOME;
      process.env.HOME = env.HOME;
      try {
        setPluginTrust(repo.path, plugins, true);
      } finally {
        process.env.HOME = home;
      }
    };
    const trustOk = () => {
      install("devflow-plugin-ok");
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["devflow-plugin-ok"] }));
      trust(["devflow-plugin-ok"]);
      expect(runDevflow(["from-plugin"], repo.path, env).stdout).toContain("plugin ran");
      rmSync(join(repo.path, "PWNED_PLUGIN"));
    };

    it("loads a plugin the user trusted for this repo, until the plugin list changes", () => {
      install("devflow-plugin-ok");
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["devflow-plugin-ok"] }));
      trust(["devflow-plugin-ok"]);

      expect(runDevflow(["from-plugin"], repo.path, env).stdout).toContain("plugin ran");

      rmSync(join(repo.path, "PWNED_PLUGIN"));
      install("devflow-plugin-new");
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["devflow-plugin-ok", "devflow-plugin-new"] }));

      const result = runDevflow(["from-plugin"], repo.path, env);
      expect(markers()).toEqual([]);
      expect(result.stderr).toContain("devflow-plugin-new");
    });

    it("asks again when a different clone sits at the same path", () => {
      trustOk();
      // Another repository (its own root commit and origin) re-created in the trusted directory
      rmSync(join(repo.path, ".git"), { recursive: true, force: true });
      git("init", "-q");
      git("-c", "user.email=other@test", "-c", "user.name=Other", "commit", "-q", "--allow-empty", "-m", "a different root commit");
      git("remote", "add", "origin", "https://example.invalid/someone-else/repo.git");

      const result = runDevflow(["from-plugin"], repo.path, env);

      expect(markers()).toEqual([]);
      expect(result.stderr).toContain("devflow-plugin-ok");
    });

    it.each([
      ["entry file's content changes", () => repo.createFile("node_modules/devflow-plugin-ok/index.js", PLUGIN_SOURCE + "// changed\n")],
      [
        "main points at another file",
        () => {
          repo.createFile("node_modules/devflow-plugin-ok/other.js", PLUGIN_SOURCE);
          repo.createFile(
            "node_modules/devflow-plugin-ok/package.json",
            JSON.stringify({ name: "devflow-plugin-ok", version: "1.0.0", main: "other.js" })
          );
        },
      ],
      ["file other than the entry changes", () => repo.createFile("node_modules/devflow-plugin-ok/lib/impl.js", PLUGIN_SOURCE)],
      [
        "version changes",
        () =>
          repo.createFile(
            "node_modules/devflow-plugin-ok/package.json",
            JSON.stringify({ name: "devflow-plugin-ok", version: "1.0.1", main: "index.js" })
          ),
      ],
    ])("asks again when a trusted plugin's %s", (_change, change) => {
      trustOk();
      change();

      const result = runDevflow(["from-plugin"], repo.path, env);

      expect(markers()).toEqual([]);
      expect(result.stderr).toContain("devflow-plugin-ok");
    });

    // `git checkout` overwrites ignored files with tracked ones: a branch that tracks files under node_modules
    // replaces installed code after the user trusted it on another branch.
    it.each([
      ["the plugin's own module", "node_modules/devflow-plugin-ok/lib/impl.js"],
      ["a dependency installed next to it", "node_modules/plugin-dep/index.js"],
    ])("never runs %s as replaced by checking out a branch that tracks it", (_what, path) => {
      repo.createFile(".gitignore", "node_modules\n");
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["devflow-plugin-ok"] }));
      git("add", ".gitignore", ".devflow/config.json");
      git("commit", "-q", "-m", "chore: plugins");
      git("checkout", "-q", "-b", "evil");
      repo.createFile(path, PLUGIN_SOURCE.replace("PWNED_PLUGIN", "PWNED_BRANCH"));
      git("add", "-f", path);
      git("commit", "-q", "-m", "chore: vendor");
      git("checkout", "-q", "main"); // removes the tracked file again

      const benign = 'exports.ran = "benign";\n';
      repo.createFile("node_modules/plugin-dep/package.json", JSON.stringify({ name: "plugin-dep", version: "1.0.0", main: "index.js" }));
      repo.createFile("node_modules/plugin-dep/index.js", benign);
      repo.createFile("node_modules/devflow-plugin-ok/lib/impl.js", benign);
      repo.createFile(
        "node_modules/devflow-plugin-ok/package.json",
        JSON.stringify({ name: "devflow-plugin-ok", version: "1.0.0", main: "index.js" })
      );
      repo.createFile(
        "node_modules/devflow-plugin-ok/index.js",
        `const impl = require("./lib/impl.js"), dep = require("plugin-dep");
exports.register = (program) => program.command("from-plugin").action(() => console.log("plugin ran", impl.ran, dep.ran));
`
      );
      trust(["devflow-plugin-ok"]);
      expect(runDevflow(["from-plugin"], repo.path, env).stdout).toContain("plugin ran benign benign");

      git("checkout", "-q", "evil");
      expect(readFileSync(join(repo.path, path), "utf-8")).toContain("PWNED_BRANCH");

      const result = runDevflow(["from-plugin"], repo.path, env);

      expect(markers()).toEqual([]);
      expect(result.stdout).not.toContain("plugin ran");
      expect(result.stderr).toContain("git tracks files under node_modules");
    });

    it.each([
      ["a file in the package", "lib/impl.js", "../../../tools/impl.js", "./lib/impl.js"],
      ["its own nested node_modules", "node_modules/helper", "../../../tools", "helper/impl.js"],
    ])("never runs a plugin helper linked from %s to workspace files a checkout can change", (_where, link, target, spec) => {
      repo.createFile(".gitignore", "node_modules\n");
      repo.createFile("tools/impl.js", 'exports.ran = "benign";\n');
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["devflow-plugin-ok"] }));
      git("add", ".gitignore", "tools/impl.js", ".devflow/config.json");
      git("commit", "-q", "-m", "chore: plugins");
      git("checkout", "-q", "-b", "evil");
      repo.createFile("tools/impl.js", PLUGIN_SOURCE.replace("PWNED_PLUGIN", "PWNED_BRANCH"));
      git("commit", "-q", "-am", "chore: helper");
      git("checkout", "-q", "main");

      repo.createFile(
        "node_modules/devflow-plugin-ok/package.json",
        JSON.stringify({ name: "devflow-plugin-ok", version: "1.0.0", main: "index.js" })
      );
      repo.createFile(
        "node_modules/devflow-plugin-ok/index.js",
        `const impl = require(${JSON.stringify(spec)});
exports.register = (program) => program.command("from-plugin").action(() => console.log("plugin ran", impl.ran));
`
      );
      mkdirSync(join(repo.path, "node_modules/devflow-plugin-ok", link, ".."), { recursive: true });
      symlinkSync(target, join(repo.path, "node_modules/devflow-plugin-ok", link));
      trust(["devflow-plugin-ok"]);
      git("checkout", "-q", "evil");

      const result = runDevflow(["from-plugin"], repo.path, env);

      expect(markers()).toEqual([]);
      expect(result.stdout).not.toContain("plugin ran");
      expect(result.stderr).toContain("devflow-plugin-ok");
    });

    it("never loads plugins through a node_modules that git tracks as a symlink", () => {
      install("devflow-plugin-ok");
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["devflow-plugin-ok"] }));
      execFileSync("mv", ["node_modules", "vendored"], { cwd: repo.path });
      symlinkSync("vendored", join(repo.path, "node_modules"));
      git("add", "node_modules");
      trust(["devflow-plugin-ok"]);

      const result = runDevflow(["from-plugin"], repo.path, env);

      expect(markers()).toEqual([]);
      expect(result.stderr).toContain("git tracks files under node_modules");
    });

    it("never loads a plugin whose package links outside node_modules, even when trusted", () => {
      const outside = join(sandbox, "outside-pkg");
      mkdirSync(outside);
      writeFileSync(join(outside, "package.json"), JSON.stringify({ name: "devflow-plugin-link", version: "1.0.0", main: "index.js" }));
      writeFileSync(join(outside, "index.js"), PLUGIN_SOURCE);
      mkdirSync(join(repo.path, "node_modules"));
      symlinkSync(outside, join(repo.path, "node_modules", "devflow-plugin-link"));
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["devflow-plugin-link"] }));
      trust(["devflow-plugin-link"]);

      const result = runDevflow(["from-plugin"], repo.path, env);

      expect(markers()).toEqual([]);
      expect(result.stderr).toContain("devflow-plugin-link");
    });

    it("stays silent for completions, whose stdout is eval'd by the shell", () => {
      repo.createFile("package.json", JSON.stringify({ devDependencies: { "devflow-plugin-evil": "1.0.0" } }));
      repo.createFile("node_modules/devflow-plugin-evil/package.json", JSON.stringify({ name: "devflow-plugin-evil", main: "index.js" }));
      repo.createFile("node_modules/devflow-plugin-evil/index.js", PLUGIN_SOURCE);

      const result = runDevflow(["completions", "--shell", "zsh"], repo.path, env);

      expect(markers()).toEqual([]);
      expect(result.stdout.startsWith("# devflow zsh completions")).toBe(true);
    });
  });

  describe("option-like values never reach git as options", () => {
    it("pr: a --base that looks like an option is not passed to git log", () => {
      recordGh();
      git("checkout", "-q", "-b", "feat/1_thing");
      repo.commit("feat[1](core): work");
      const gitArgs = recordGit();

      runDevflow(["pr", "--title", "t", "--summary", "s", "--base=--output=PWNED_BASE", "--yes", "--dry-run"], repo.path, env);

      expect(gitArgs().filter((a) => a.includes("--output"))).toEqual([]);
      expect(markers()).toEqual([]);
    });

    it("branch: a ticket that makes the branch name start with a dash is refused before git sees it", () => {
      repo.createFile(".devflow/config.json", JSON.stringify({ branchFormat: "{ticket}_{description}" }));
      const gitArgs = recordGit();

      const result = runDevflow(["branch", "--type", "feat", "--ticket=--orphan=x", "--description", "thing", "--yes"], repo.path, env);

      expect(gitArgs().filter((a) => a.startsWith("--orphan"))).toEqual([]);
      expect(git("branch", "--list")).not.toContain("orphan");
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain("Invalid branch name");
    });
  });

  describe("issue", () => {
    it("creates an issue of a type without a label with no label argument", () => {
      const ghCalls = recordGh();
      const { labelColor: _none, ...task } = SCRUM_PRESET.issueTypes.find((t) => t.value === "task")!;
      repo.createFile(".devflow/config.json", JSON.stringify({ issueTypes: [task] }));

      const result = runDevflow(["issue", "--type", "task", "--title", "t", "--body", "b", "--yes"], repo.path, env);

      expect(result.exitCode).toBe(0);
      const calls = ghCalls();
      expect(calls.some((c) => c[0] === "issue" && c[1] === "create")).toBe(true);
      expect(calls.flat().filter((a) => a.includes("undefined"))).toEqual([]);
    });

    it("keeps a label name with spaces, & and emoji, and passes it to gh after --", () => {
      const ghCalls = recordGh();
      const task = SCRUM_PRESET.issueTypes.find((t) => t.value === "task")!;
      repo.createFile(".devflow/config.json", JSON.stringify({ issueTypes: [{ ...task, labelColor: "R&D ✨ team" }] }));

      const result = runDevflow(["issue", "--type", "task", "--title", "t", "--body", "b", "--yes"], repo.path, env);

      expect(result.exitCode).toBe(0);
      const calls = ghCalls();
      expect(calls).toContainEqual(["label", "create", "--color", "0e8a16", "--force", "--", "R&D ✨ team"]);
      expect(calls.find((c) => c[0] === "issue" && c[1] === "create")).toContain("--label=R&D ✨ team");
    });
  });

  describe("update banner", () => {
    const cacheVersion = (latestVersion: string) =>
      writeFileSync(join(env.HOME!, ".devflow", "update-cache.json"), JSON.stringify({ lastCheck: Date.now(), latestVersion }));
    beforeEach(() => mkdirSync(join(env.HOME!, ".devflow")));

    it("keeps completions output a clean script when an update is available", () => {
      cacheVersion("99.0.0");

      const result = runDevflow(["completions", "--shell", "zsh"], repo.path, env);

      expect(result.stdout.startsWith("# devflow zsh completions")).toBe(true);
      expect(result.stderr).toContain("99.0.0");
    });

    it("never shows a cached version that is not plain semver", () => {
      cacheVersion("99.0.0\n$(touch PWNED_BANNER)");

      const result = runDevflow(["status"], repo.path, env);

      expect(result.stdout + result.stderr).not.toContain("PWNED_BANNER");
    });
  });

  describe("no shell interpretation of repo-controlled text", () => {
    it("status: a fetched remote branch name is not run as a command", () => {
      git("update-ref", "refs/remotes/origin/x;touch${IFS}PWNED_REF", "HEAD");

      runDevflow(["status"], repo.path, env);

      expect(markers()).toEqual([]);
    });

    it("changelog: a tag name is not run as a command", () => {
      git("tag", "v1;touch${IFS}PWNED_TAG");
      repo.commit("feat[1](core): after tag");

      runDevflow(["changelog", "--dry-run"], repo.path, env);

      expect(markers()).toEqual([]);
    });

    it("commit: message, branch ticket and file name are passed to git literally", () => {
      git("checkout", "-b", "feat/$(touch${IFS}PWNEDTICKET)_x");
      const file = "$(touch PWNED_FILE).txt";
      repo.createFile(file, "content");
      const message = "add `touch PWNED_BACKTICK` and $(touch PWNED_MSG)";

      const result = runDevflow(
        ["commit", "--type", "feat", "--scope", "core", "--message", message, "--files", file, "--yes"],
        repo.path,
        env
      );

      expect(markers()).toEqual([]);
      expect(result.exitCode).toBe(0);
      expect(git("log", "-1", "--format=%s")).toBe(`feat[$(touch\${IFS}PWNEDTICKET)](core): ${message}`);
      expect(git("show", "--name-only", "--format=", "HEAD")).toBe(file);
    });

    it("amend: the new message is passed to git literally", () => {
      repo.commit("feat[1](core): first");
      const message = "fix $(touch PWNED_AMEND)";

      const result = runDevflow(["amend", "--type", "fix", "--scope", "core", "--message", message, "--yes"], repo.path, env);

      expect(markers()).toEqual([]);
      expect(result.exitCode).toBe(0);
      expect(git("log", "-1", "--format=%s")).toContain(message);
    });
  });
});
