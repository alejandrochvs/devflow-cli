import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "fs";
import { resolve } from "path";
import { homedir } from "os";
import { createHash } from "crypto";
import { Command } from "commander";
import { confirm } from "@inquirer/prompts";
import { yellow } from "./colors.js";

const PLUGIN_PREFIX = "devflow-plugin-";
// npm package names only: no paths, so a plugin always resolves inside <repo>/node_modules.
const PACKAGE_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

type TrustStore = Record<string, { plugins: string; trusted: boolean }>;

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

function pluginListHash(plugins: string[]): string {
  return createHash("sha256").update(JSON.stringify([...plugins].sort())).digest("hex");
}

/** Records the user's decision for this repo and this exact plugin list, outside the repo. */
export function setPluginTrust(cwd: string, plugins: string[], trusted: boolean): void {
  const store = readTrustStore();
  store[realpathSync(cwd)] = { plugins: pluginListHash(plugins), trusted };
  mkdirSync(resolve(homedir(), ".devflow"), { recursive: true });
  writeFileSync(trustStorePath(), JSON.stringify(store, null, 2));
}

/** true/false when the user decided on this exact plugin list for this repo, undefined otherwise. */
function getPluginTrust(cwd: string, plugins: string[]): boolean | undefined {
  const entry = readTrustStore()[realpathSync(cwd)];
  if (!entry || entry.plugins !== pluginListHash(plugins)) return undefined;
  return entry.trusted === true;
}

function isInteractive(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY) && !process.env.CI;
}

/**
 * Loads plugins named by the repo's package.json and .devflow/config.json. Both files come from the
 * checked-out repo, so nothing is imported until the user has trusted this plugin list for this repo.
 * The decision is asked once, interactively; non-interactive runs never trust on their own.
 */
export async function loadPlugins(program: Command, cwd: string = process.cwd()): Promise<void> {
  const plugins: string[] = [];
  for (const name of findPlugins(cwd)) {
    if (typeof name === "string" && PACKAGE_NAME.test(name)) {
      plugins.push(name);
    } else {
      console.error(yellow(`⚠ Ignoring plugin ${JSON.stringify(name)}: plugins must be npm package names.`));
    }
  }
  if (plugins.length === 0) return;

  let trusted = getPluginTrust(cwd, plugins);
  if (trusted === undefined && isInteractive()) {
    try {
      trusted = await confirm({
        message: `This repository asks devflow to load plugins, which run code on your machine:\n  ${plugins.join("\n  ")}\nTrust these plugins for ${cwd}?`,
        default: false,
      });
      setPluginTrust(cwd, plugins, trusted);
    } catch {
      trusted = false;
    }
  }
  if (trusted === false) return; // declined earlier for this exact list
  if (trusted === undefined) {
    console.error(
      yellow(`⚠ Plugins not loaded (not trusted for this repository): ${plugins.join(", ")}.`) +
        (isInteractive() ? "" : " Run devflow in a terminal to review them.")
    );
    return;
  }

  for (const pluginName of plugins) {
    try {
      // Try to resolve the plugin from node_modules
      const pluginPath = resolve(cwd, "node_modules", pluginName);
      if (!existsSync(pluginPath)) continue;

      const pkgJson = resolve(pluginPath, "package.json");
      if (!existsSync(pkgJson)) continue;

      const pkg = JSON.parse(readFileSync(pkgJson, "utf-8"));
      const mainFile = pkg.main || pkg.exports?.["."] || "index.js";
      const entryPoint = resolve(pluginPath, mainFile);

      const mod: PluginModule = await import(entryPoint);
      if (typeof mod.register === "function") {
        mod.register(program);
      }
    } catch (err) {
      console.error(yellow(`⚠ Failed to load plugin: ${pluginName}`));
    }
  }
}
