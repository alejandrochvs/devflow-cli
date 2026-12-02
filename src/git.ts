import { execFileSync } from "child_process";

const PROTECTED_BRANCHES = ["main", "master", "develop", "production"];

/** Refs read from git can still be named like options (a tag "--output=x"); never pass those as arguments. */
export function isOptionLike(ref: string): boolean {
  return ref.startsWith("-");
}

/**
 * The commit a user- or config-provided revision (a PR base, a tag) names, as an object id, so it can
 * be put in a range without git reading it as an option. undefined when it names no commit.
 */
export function resolveCommit(rev: string): string | undefined {
  if (!rev || isOptionLike(rev)) return undefined;
  try {
    // No --end-of-options (older gits lack it for rev-parse): a leading "-" is refused above, and the
    // ^{commit} suffix keeps the argument a revision.
    return execFileSync("git", ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Throws unless `name` is a valid branch name that git cannot read as an option. */
export function assertBranchName(name: string): void {
  let valid = !isOptionLike(name);
  if (valid) {
    try {
      execFileSync("git", ["check-ref-format", "--branch", name], { stdio: "ignore" });
    } catch {
      valid = false;
    }
  }
  if (!valid) throw new Error(`Invalid branch name: ${JSON.stringify(name)}. Check the ticket, type and branchFormat.`);
}

export function getBranch(): string {
  return execFileSync("git", ["branch", "--show-current"], { encoding: "utf-8" }).trim();
}

interface ParsedBranch {
  type: string | undefined;
  ticket: string;
  description: string;
}

export function parseBranch(branch: string, format?: string): ParsedBranch {
  // Default format for backwards compatibility
  const fmt = format || "{type}/{ticket}_{description}";

  // Determine which placeholders exist in the format
  const hasTicket = fmt.includes("{ticket}");

  // Build regex from format - replace placeholders with capture groups
  // Escape special regex chars first, then replace placeholders
  let regexStr = fmt
    .replace(/[.*+?^${}()|[\]\\]/g, (c) => (c === "{" || c === "}" ? c : "\\" + c))
    .replace("{type}", "([^/]+)")
    .replace("{ticket}", "([^_]+)")
    .replace("{description}", "(.+)")
    .replace("{scope}", "([^/]+)");

  // Find the order of placeholders in the format
  const placeholderOrder: string[] = [];
  const placeholderRegex = /\{(type|ticket|description|scope)\}/g;
  let placeholderMatch;
  while ((placeholderMatch = placeholderRegex.exec(fmt)) !== null) {
    placeholderOrder.push(placeholderMatch[1]);
  }

  const match = branch.match(new RegExp(`^${regexStr}$`));
  if (!match) {
    return { type: undefined, ticket: "UNTRACKED", description: branch };
  }

  // Map captures back to field names based on placeholder order
  const result: Record<string, string> = {};
  for (let i = 0; i < placeholderOrder.length; i++) {
    result[placeholderOrder[i]] = match[i + 1];
  }

  return {
    type: result.type,
    ticket: hasTicket ? (result.ticket || "UNTRACKED") : "UNTRACKED",
    description: (result.description || branch).replace(/-/g, " "),
  };
}

export function inferTicket(format?: string): string {
  try {
    const branch = getBranch();
    const parsed = parseBranch(branch, format);
    return parsed.ticket;
  } catch {
    // Not on a branch
  }
  return "UNTRACKED";
}

export function inferScope(): string | undefined {
  try {
    const log = execFileSync("git", ["log", "main..HEAD", "--format=%s"], {
      encoding: "utf-8",
    }).trim();
    if (!log) return undefined;
    const lines = log.split("\n");
    for (const line of lines) {
      const match = line.match(/^\w+\[.*?\]!?\(([^)]+)\)/);
      if (match) return match[1];
    }
  } catch {
    // No commits on branch or main doesn't exist
  }
  return undefined;
}

export function getCommits(base: string): string[] {
  const baseId = resolveCommit(base);
  if (!baseId) return [];
  try {
    const log = execFileSync("git", ["log", `${baseId}..HEAD`, "--format=%s"], { encoding: "utf-8" }).trim();
    return log ? log.split("\n") : [];
  } catch {
    return [];
  }
}

export function getScopesFromCommits(commits: string[]): string[] {
  const scopes = new Set<string>();
  for (const commit of commits) {
    const match = commit.match(/\(([^)]+)\)/);
    if (match) scopes.add(match[1]);
  }
  return [...scopes];
}

export function getDefaultBase(currentBranch: string): string {
  try {
    const remoteBranches = execFileSync("git", ["branch", "-r"], { encoding: "utf-8" })
      .trim()
      .split("\n")
      .map((b) => b.trim())
      .filter((b) => b && !b.includes("HEAD") && !b.endsWith(`/${currentBranch}`) && !isOptionLike(b.replace(/^origin\//, "")));

    let closest = "main";
    let minAhead = Infinity;

    for (const remote of remoteBranches) {
      try {
        const mergeBase = execFileSync("git", ["merge-base", "HEAD", remote], {
          encoding: "utf-8",
        }).trim();
        const ahead = execFileSync("git", ["rev-list", "--count", `${mergeBase}..HEAD`], {
          encoding: "utf-8",
        }).trim();
        const count = parseInt(ahead, 10);
        if (count < minAhead) {
          minAhead = count;
          closest = remote.replace(/^origin\//, "");
        }
      } catch {
        // Skip branches that can't be compared
      }
    }

    return closest;
  } catch {
    return "main";
  }
}

export function getRepoDefaultBranch(): string {
  try {
    const ref = execFileSync("git", ["symbolic-ref", "refs/remotes/origin/HEAD"], {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "ignore"],
    }).trim();
    const name = ref.replace(/^refs\/remotes\/origin\//, "");
    if (isOptionLike(name)) throw new Error("option-like default branch");
    return name;
  } catch {
    for (const candidate of ["main", "master", "trunk", "develop"]) {
      try {
        execFileSync("git", ["rev-parse", "--verify", candidate], { stdio: "ignore" });
        return candidate;
      } catch {
        // try next
      }
    }
    return "main";
  }
}

export function isGhInstalled(): boolean {
  try {
    execFileSync("gh", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function checkGhInstalled(): void {
  try {
    execFileSync("gh", ["--version"], { stdio: "ignore" });
  } catch {
    console.error("Error: GitHub CLI (gh) is not installed.");
    console.error("Install it with: brew install gh");
    console.error("Then authenticate: gh auth login");
    process.exit(1);
  }
}

export function isProtectedBranch(branch?: string): boolean {
  const current = branch || getBranch();
  return PROTECTED_BRANCHES.includes(current);
}
