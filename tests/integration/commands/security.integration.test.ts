/**
 * Security regressions: a checked-out repo must not be able to run code on the
 * machine of whoever runs devflow in it (plugins, ref names, message text).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { createTestRepo, type TestRepo } from "../helpers/git-fixture.js";
import { runDevflow } from "../helpers/cli-runner.js";
import { setPluginTrust } from "../../../src/plugins.js";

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

    it("loads a plugin the user trusted for this repo, until the plugin list changes", () => {
      const install = (name: string) => {
        repo.createFile(`node_modules/${name}/package.json`, JSON.stringify({ name, main: "index.js" }));
        repo.createFile(`node_modules/${name}/index.js`, PLUGIN_SOURCE);
      };
      install("devflow-plugin-ok");
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["devflow-plugin-ok"] }));
      const home = process.env.HOME;
      process.env.HOME = env.HOME;
      try {
        setPluginTrust(repo.path, ["devflow-plugin-ok"], true);
      } finally {
        process.env.HOME = home;
      }

      expect(runDevflow(["from-plugin"], repo.path, env).stdout).toContain("plugin ran");

      rmSync(join(repo.path, "PWNED_PLUGIN"));
      install("devflow-plugin-new");
      repo.createFile(".devflow/config.json", JSON.stringify({ plugins: ["devflow-plugin-ok", "devflow-plugin-new"] }));

      const result = runDevflow(["from-plugin"], repo.path, env);
      expect(markers()).toEqual([]);
      expect(result.stderr).toContain("devflow-plugin-new");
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
});
