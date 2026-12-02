import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { checkboxWithBack, selectWithBack } from "../src/prompts.js";
import { commitCommand } from "../src/commands/commit.js";
import { fixupCommand } from "../src/commands/fixup.js";

vi.mock("../src/prompts.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/prompts.js")>()),
  checkboxWithBack: vi.fn(),
  selectWithBack: vi.fn(),
}));

// The picker hands git the names the user ticked; a name like "x*" must stage that one file, not
// every file the pattern matches.
describe("file picker", () => {
  const cwd = process.cwd();
  let dir: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf-8" }).trim();
  // Stops the flow at the first prompt after staging, the way Ctrl-C does.
  const cancelled = Object.assign(new Error("cancelled"), { name: "ExitPromptError" });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "devflow-picker-"));
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@test");
    git("config", "user.name", "T");
    git("commit", "-q", "--allow-empty", "-m", "init");
    git("checkout", "-q", "-b", "feat/1_thing");
    git("commit", "-q", "--allow-empty", "-m", "feat[1]: one");
    git("commit", "-q", "--allow-empty", "-m", "feat[1]: two");
    writeFileSync(join(dir, "x*"), "picked\n");
    writeFileSync(join(dir, "xyz"), "not picked\n");
    process.chdir(dir);
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("exit");
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.mocked(checkboxWithBack).mockReset().mockResolvedValue(["x*"]);
    vi.mocked(selectWithBack).mockReset().mockRejectedValue(cancelled);
  });

  afterEach(() => {
    process.chdir(cwd);
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["commit", () => {
      vi.mocked(selectWithBack).mockResolvedValueOnce("select"); // "Select specific files"
      return commitCommand();
    }],
    ["fixup", () => fixupCommand()],
  ])("%s stages exactly the picked file", async (_cmd, run) => {
    await expect(run()).rejects.toThrow("exit");

    expect(git("diff", "--cached", "--name-only").split("\n")).toEqual(["x*"]);
  });
});
