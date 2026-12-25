import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { readText, repositoryRoot, workspaceVersion } from "./workspace";

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const MANIFEST_VERSION = /(\[workspace\.package\][^\[]*?^version\s*=\s*)"[^"]+"/m;
const SPEC_VERSION = /\*\*Workspace package version:\*\* `[^`]+`/;
const UNRELEASED = /^## \[Unreleased\][ \t]*$/m;

function replaceOnce(text: string, pattern: RegExp, replacement: string, label: string): string {
  if (!pattern.test(text)) throw new Error(`cannot locate ${label}`);
  return text.replace(pattern, replacement);
}

function nextPatchVersion(version: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+]|$)/.exec(version);
  if (!match) throw new Error(`cannot auto-increment non numeric release version: ${version}`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function updateVersion(root: string, requested?: string): string {
  const version = requested || nextPatchVersion(workspaceVersion(root));
  if (!SEMVER.test(version)) throw new Error(`version is not semantic version text: ${version}`);
  const read = (name: string) => readText(root, name).replaceAll("\r\n", "\n");

  const changelog = read("CHANGELOG.md");
  const heading = `## [${version}] - ${today()}`;
  // NOTE-001: คำนวณครบทุกไฟล์ก่อนเขียน ถ้าไฟล์ใดผิดรูปจะไม่มีไฟล์ไหนถูกแก้ครึ่งทาง
  const updated = {
    "Cargo.toml": replaceOnce(read("Cargo.toml"), MANIFEST_VERSION, `$1"${version}"`, "workspace package version"),
    "SPEC.md": replaceOnce(
      read("SPEC.md"),
      SPEC_VERSION,
      `**Workspace package version:** \`${version}\``,
      "SPEC workspace version",
    ),
    "CHANGELOG.md": changelog.includes(heading)
      ? changelog
      : replaceOnce(changelog, UNRELEASED, `## [Unreleased]\n\n${heading}`, "Unreleased changelog heading"),
  };
  for (const [name, text] of Object.entries(updated)) writeFileSync(join(root, name), text);
  return version;
}

if (import.meta.main) {
  if (Bun.argv.length > 3) {
    console.log("usage: bun tools/bump_version.ts [<semantic-version>]");
    process.exitCode = 2;
  } else {
    console.log(`version-updated=${updateVersion(repositoryRoot, Bun.argv[2])}`);
  }
}
