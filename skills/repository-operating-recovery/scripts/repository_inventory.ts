// Produces a read-only repository operating-layer inventory as JSON.
import { statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT_FILES = [
  "README.md", "README.th.md", "SPEC.md", "TODO.md", "CHANGELOG.md", "AGENTS.md", "Justfile",
  "Cargo.toml", "rust-toolchain.toml", "rustfmt.toml", "clippy.toml", "nextest.toml", "deny.toml",
];
const DIRECTORIES = [
  "schema", "research", "benchmarks", "data", "tests", "tools", ".learnings", ".github/workflows",
  "docs", "scripts", "presentation", "target", "dist",
];
const IGNORED_DIRECTORIES = new Set([".git", "target", "dist", "node_modules"]);

export function inventory(directory: string) {
  const root = resolve(directory);
  const stat = (name: string) => statSync(join(root, name), { throwIfNoEntry: false });
  const markdownFiles = [...new Bun.Glob("**/*.md").scanSync({ cwd: root, dot: true })]
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => !path.split("/").some((part) => IGNORED_DIRECTORIES.has(part)))
    .sort();
  return {
    root,
    rootFiles: Object.fromEntries(ROOT_FILES.map((name) => [name, stat(name)?.isFile() ?? false])),
    directories: Object.fromEntries(
      DIRECTORIES.map((name) => [name, stat(name)?.isDirectory() ?? false]),
    ),
    markdownFiles,
    legacyCandidates: markdownFiles.filter((path) => /^docs\/|report|snapshot/i.test(path)),
  };
}

if (import.meta.main) {
  const directory = Bun.argv[2];
  if (directory) console.log(JSON.stringify(inventory(directory), null, 2));
  else {
    console.error("Usage: bun repository_inventory.ts <repo-root>");
    process.exitCode = 2;
  }
}
