import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "fs";
import { isAbsolute, join, relative, resolve } from "path";
import { execFileSync } from "child_process";
import { homedir } from "os";
import { createHash } from "crypto";
import { Command } from "commander";
import { confirm } from "@inquirer/prompts";
import { yellow } from "./colors.js";

const PLUGIN_PREFIX = "devflow-plugin-";
// npm package names only: no paths, so a plugin always resolves inside <repo>/node_modules.
const PACKAGE_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

type TrustStore = Record<string, { key: string; trusted: boolean }>;

interface PluginModule {
  register: (program: Command) => void;
}

function findPlugins(cwd: string): string[] {
  const plugins: string[] = [];

  // Check package.json for devflow plugins in dependencies
  const pkgPath = resolve(cwd, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
      const allDeps = {
        ...pkg.dependencies,
        ...pkg.devDependencies,
      };
      for (const dep of Object.keys(allDeps || {})) {
        if (dep.startsWith(PLUGIN_PREFIX) || dep.startsWith("@") && dep.includes(`/${PLUGIN_PREFIX}`)) {
          plugins.push(dep);
        }
      }
    } catch {
      // ignore
    }
  }

  // Check devflow config for explicit plugin list
  const configPath = resolve(cwd, ".devflow/config.json");
  if (existsSync(configPath)) {
    try {
      const config = JSON.parse(readFileSync(configPath, "utf-8"));
      if (Array.isArray(config.plugins)) {
        for (const plugin of config.plugins) {
          if (!plugins.includes(plugin)) {
            plugins.push(plugin);
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return plugins;
}

function trustStorePath(): string {
  return resolve(homedir(), ".devflow", "trusted-plugins.json");
}

function readTrustStore(): TrustStore {
  try {
    return JSON.parse(readFileSync(trustStorePath(), "utf-8"));
  } catch {
    return {};
  }
}

/** What a plugin name resolves to on disk; `problem` is set when it must not be loaded. */
interface ResolvedPlugin {
  name: string;
  dir?: string;
  packageName?: unknown;
  version?: unknown;
  entry?: string;
  entrySha256?: string;
  dirSha256?: string;
  problem?:
    | "not installed"
    | "resolves outside node_modules"
    | "entry file is outside the package"
    | "links outside the package"
    | "unreadable";
}

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

class LinksOutside extends Error {}

/**
 * Every file of a package (path and content, symlinks by their target), in a stable order. Nested
 * node_modules are not hashed, only checked for links; dependencies installed next to the plugin
 * (hoisted) are not covered here. A symlink anywhere in the package, nested node_modules included, must
 * resolve inside it: one into the workspace would let a checkout change the code it points at without
 * changing the hash (throws LinksOutside).
 * Throws when anything can't be read, so the plugin is treated as unreadable rather than half-hashed.
 */
function hashPackageDir(dir: string): string {
  const hash = createHash("sha256");
  const walk = (rel: string, hashed: boolean) => {
    const names = readdirSync(join(dir, rel)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const name of names) {
      const path = rel ? `${rel}/${name}` : name;
      const stat = lstatSync(join(dir, path));
      if (stat.isSymbolicLink()) {
        if (!isInside(realpathSync(join(dir, path)), dir)) throw new LinksOutside();
        if (hashed) hash.update(`link\0${path}\0${readlinkSync(join(dir, path))}\0`);
      } else if (stat.isDirectory()) {
        walk(path, hashed && name !== "node_modules");
      } else if (!hashed) {
        continue;
      } else if (stat.isFile()) {
        const content = readFileSync(join(dir, path));
        hash.update(`file\0${path}\0${content.length}\0`).update(content);
      } else {
        hash.update(`other\0${path}\0`);
      }
    }
  };
  walk("", true);
  return hash.digest("hex");
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function resolvePlugin(cwd: string, name: string): ResolvedPlugin {
  const linkPath = resolve(cwd, "node_modules", name);
  if (!existsSync(linkPath)) return { name, problem: "not installed" };
  try {
    const dir = realpathSync(linkPath);
    if (!isInside(dir, realpathSync(resolve(cwd, "node_modules")))) {
      return { name, dir, problem: "resolves outside node_modules" };
    }
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf-8"));
    const exported = pkg.exports?.["."];
    const main = typeof pkg.main === "string" ? pkg.main : typeof exported === "string" ? exported : "index.js";
    const entry = realpathSync(resolve(dir, main));
    if (!isInside(entry, dir)) return { name, dir, problem: "entry file is outside the package" };
    return {
      name,
      dir,
      packageName: pkg.name,
      version: pkg.version,
      entry,
      // The entry may sit in the package's own node_modules, which the directory hash skips
      entrySha256: sha256(readFileSync(entry)),
      dirSha256: hashPackageDir(dir),
    };
  } catch (err) {
    return { name, problem: err instanceof LinksOutside ? "links outside the package" : "unreadable" };
  }
}

function gitOutput(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/**
 * What git tracks under any node_modules (or as a node_modules entry itself, such as a symlink): "" when
 * nothing, undefined when it can't tell. `git checkout` overwrites ignored files with tracked ones, so a
 * branch that tracks files there swaps installed plugin code (or its dependencies) without asking.
 */
function trackedNodeModules(cwd: string): string | undefined {
  if (gitOutput(cwd, ["rev-parse", "--is-inside-work-tree"]) !== "true") return "";
  try {
    return execFileSync(
      "git",
      ["ls-files", "-s", "--", ":(top,glob,icase)**/node_modules/**", ":(top,glob,icase)**/node_modules"],
      { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024 }
    );
  } catch {
    return undefined;
  }
}

/** Repo-controlled text (package version, paths) is shown in the trust prompt only as printable text. */
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const printable = (value: unknown) => String(value).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?");
const displayVersion = (version: unknown) =>
  typeof version === "string" && SEMVER.test(version) ? version : `(invalid version ${JSON.stringify(printable(version).slice(0, 40))})`;

/**
 * Everything the user's decision is about: this checkout (path, first root commit, origin, what it tracks under
 * node_modules) and, in order, what each plugin resolves to (directory, package name and version, entry file,
 * and the hashes of the entry and of the whole package). Any change asks again.
 */
function trustKey(cwd: string, plugins: ResolvedPlugin[]): string {
  const checkout = {
    path: realpathSync(cwd),
    rootCommit: gitOutput(cwd, ["rev-list", "--max-parents=0", "HEAD"]).split("\n")[0],
    origin: gitOutput(cwd, ["config", "--get", "remote.origin.url"]),
    trackedNodeModules: sha256(trackedNodeModules(cwd) ?? "unknown"),
  };
  return sha256(
    JSON.stringify({
      checkout,
      plugins: plugins.map(({ name, dir, packageName, version, entry, entrySha256, dirSha256, problem }) => ({
        name, dir, packageName, version, entry, entrySha256, dirSha256, problem,
      })),
    })
  );
}

function recordTrust(cwd: string, key: string, trusted: boolean): void {
  const store = readTrustStore();
  store[realpathSync(cwd)] = { key, trusted };
  mkdirSync(resolve(homedir(), ".devflow"), { recursive: true });
  writeFileSync(trustStorePath(), JSON.stringify(store, null, 2));
}

/** Records the user's decision for this checkout and what these plugins resolve to now, outside the repo. */
export function setPluginTrust(cwd: string, plugins: string[], trusted: boolean): void {
  recordTrust(cwd, trustKey(cwd, plugins.map((name) => resolvePlugin(cwd, name))), trusted);
}

/** true/false when the user decided on exactly this checkout and these resolved plugins, undefined otherwise. */
function getPluginTrust(cwd: string, key: string): boolean | undefined {
  const entry = readTrustStore()[realpathSync(cwd)];
  if (!entry || entry.key !== key) return undefined;
  return entry.trusted === true;
}

function isInteractive(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY) && !process.env.CI;
}

/**
 * Loads plugins named by the repo's package.json and .devflow/config.json. Both files come from the
 * checked-out repo, so nothing is imported until the user has trusted this checkout and exactly what
 * the plugins resolve to. The decision is asked once, interactively; non-interactive runs never trust
 * on their own. A plugin whose package or entry file leaves the repo's node_modules is never loaded.
 */
export async function loadPlugins(program: Command, cwd: string = process.cwd()): Promise<void> {
  const names: string[] = [];
  for (const name of findPlugins(cwd)) {
    if (typeof name === "string" && PACKAGE_NAME.test(name)) {
      names.push(name);
    } else {
      console.error(yellow(`⚠ Ignoring plugin ${JSON.stringify(name)}: plugins must be npm package names.`));
    }
  }
  if (names.length === 0) return;

  const resolved = names.map((name) => resolvePlugin(cwd, name));
  for (const p of resolved) {
    if (p.problem && p.problem !== "not installed") {
      console.error(yellow(`⚠ Not loading plugin ${p.name}: ${p.problem}${p.dir ? ` (${printable(p.dir)})` : ""}.`));
    }
  }
  const loadable = resolved.filter((p) => !p.problem);
  if (loadable.length === 0) return;

  const tracked = trackedNodeModules(cwd);
  if (tracked !== "") {
    console.error(
      yellow(
        `⚠ Plugins not loaded: ${
          tracked === undefined
            ? "could not check what git tracks under node_modules"
            : "git tracks files under node_modules in this repository, so a checkout can replace installed plugin code"
        }. Untrack them (git rm -r --cached <path>/node_modules) to use plugins: ${loadable.map((p) => p.name).join(", ")}.`
      )
    );
    return;
  }

  const key = trustKey(cwd, resolved);
  let trusted = getPluginTrust(cwd, key);
  if (trusted === undefined && isInteractive()) {
    try {
      trusted = await confirm({
        message: `This repository asks devflow to load plugins, which run code on your machine:\n  ${loadable
          .map((p) => `${p.name}@${displayVersion(p.version)} (${printable(p.dir)})`)
          .join("\n  ")}\nTrust these plugins for ${printable(cwd)}?`,
        default: false,
      });
      recordTrust(cwd, key, trusted);
    } catch {
      trusted = false;
    }
  }
  if (trusted === false) return; // declined earlier for exactly this checkout and these plugins
  if (trusted === undefined) {
    console.error(
      yellow(`⚠ Plugins not loaded (not trusted for this repository): ${loadable.map((p) => p.name).join(", ")}.`) +
        (isInteractive() ? "" : " Run devflow in a terminal to review them.")
    );
    return;
  }

  for (const plugin of loadable) {
    try {
      // The same file that was hashed into the trust key
      const mod: PluginModule = await import(plugin.entry!);
      if (typeof mod.register === "function") {
        mod.register(program);
      }
    } catch {
      console.error(yellow(`⚠ Failed to load plugin: ${plugin.name}`));
    }
  }
}
