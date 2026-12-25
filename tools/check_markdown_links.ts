import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { findFiles, readText, repositoryRoot } from "./workspace";

const LINK = /(?<!!)\[[^\]]*\]\(([^)]+)\)/g;
const IGNORED_DIRECTORIES = new Set(["target", ".learnings"]);

export function findBrokenLocalLinks(root: string): { source: string; target: string }[] {
  return findFiles(root, "**/*.md")
    .filter((path) => !path.split("/").some((part) => IGNORED_DIRECTORIES.has(part)))
    .flatMap((source) =>
      [...readText(root, source).matchAll(LINK)]
        .map((match) => match[1].trim().replace(/^[<>]+|[<>]+$/g, ""))
        .filter((target) => target && !/^(#|https?:\/\/|mailto:)/.test(target))
        .filter((target) => {
          const path = target.split("#", 1)[0];
          return path && !existsSync(join(root, dirname(source), path));
        })
        .map((target) => ({ source, target })),
    );
}

if (import.meta.main) {
  const broken = findBrokenLocalLinks(repositoryRoot);
  for (const { source, target } of broken) {
    console.log(`broken local Markdown link: ${source} -> ${target}`);
  }
  if (broken.length === 0) console.log("markdown-links=passed");
  process.exitCode = broken.length === 0 ? 0 : 1;
}
