import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const repositoryRoot = resolve(import.meta.dir, "..");

export function readText(root: string, name: string): string {
  return readFileSync(join(root, name), "utf8");
}

export function workspaceVersion(root: string): string {
  const manifest = Bun.TOML.parse(readText(root, "Cargo.toml")) as {
    workspace: { package: { version: string } };
  };
  return manifest.workspace.package.version;
}

/** Files under `root` that match `pattern`, sorted, including those in dot directories. */
export function findFiles(root: string, pattern: string): string[] {
  return [...new Bun.Glob(pattern).scanSync({ cwd: root, dot: true })]
    .map((path) => path.replaceAll("\\", "/"))
    .sort();
}
