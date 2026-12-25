import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot, workspaceVersion } from "./workspace";

/** Archives the committed files of `root`, so local secrets and build output stay out. */
export function createSourceArchive(root: string, archive: string): void {
  const result = Bun.spawnSync(
    ["git", "archive", "--prefix=bl1nk-kept/", `--output=${archive}`, "HEAD"],
    { cwd: root, stderr: "pipe" },
  );
  if (!result.success) throw new Error(`git archive failed: ${result.stderr.toString().trim()}`);
}

if (import.meta.main) {
  const output = join(repositoryRoot, "dist");
  mkdirSync(output, { recursive: true });
  // NOTE-001: git เลือกชนิดไฟล์จากนามสกุลของ --output
  for (const extension of ["zip", "tar.gz"]) {
    const archive = join(output, `bl1nk-kept-${workspaceVersion(repositoryRoot)}-source.${extension}`);
    createSourceArchive(repositoryRoot, archive);
    console.log(`source-package=${archive}`);
  }
}
