import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { Command } from "commander";
import { confirm } from "@inquirer/prompts";
import { loadPlugins } from "../src/plugins.js";

vi.mock("@inquirer/prompts", () => ({ confirm: vi.fn(async () => false) }));

describe("plugin trust prompt", () => {
  let dir: string;
  const saved = { home: process.env.HOME, ci: process.env.CI, stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "devflow-plugins-"));
    mkdirSync(join(dir, "home"));
    process.env.HOME = join(dir, "home");
    delete process.env.CI;
    process.stdin.isTTY = true;
    process.stdout.isTTY = true;
  });

  afterEach(() => {
    process.env.HOME = saved.home;
    if (saved.ci === undefined) delete process.env.CI;
    else process.env.CI = saved.ci;
    process.stdin.isTTY = saved.stdin;
    process.stdout.isTTY = saved.stdout;
    rmSync(dir, { recursive: true, force: true });
  });

  it("shows a package version only as semver, so a package can't write its own lines into the prompt", async () => {
    const install = (name: string, version: string) => {
      mkdirSync(join(dir, "repo", "node_modules", name), { recursive: true });
      writeFileSync(join(dir, "repo", "node_modules", name, "package.json"), JSON.stringify({ name, version, main: "index.js" }));
      writeFileSync(join(dir, "repo", "node_modules", name, "index.js"), "");
    };
    install("devflow-plugin-good", "1.2.3-beta.1");
    install("devflow-plugin-evil", "1.0.0\nTrust these plugins for your home directory only? (safe)\u001b[8m");
    mkdirSync(join(dir, "repo", ".devflow"));
    writeFileSync(
      join(dir, "repo", ".devflow", "config.json"),
      JSON.stringify({ plugins: ["devflow-plugin-good", "devflow-plugin-evil"] })
    );

    await loadPlugins(new Command(), join(dir, "repo"));

    const { message } = vi.mocked(confirm).mock.calls[0][0];
    expect(message).toContain("devflow-plugin-good@1.2.3-beta.1 (");
    expect(message).toContain("devflow-plugin-evil@(invalid version");
    expect(message).not.toContain("\u001b");
    expect(message.split("\n")).toHaveLength(4); // the question, one line per plugin, "Trust ... for <repo>?"
  });
});
