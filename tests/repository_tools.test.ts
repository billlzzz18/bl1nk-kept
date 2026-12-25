import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { updateVersion } from "../tools/bump_version";
import { findBrokenLocalLinks } from "../tools/check_markdown_links";
import { findNoteCommentErrors } from "../tools/check_note_comments";
import { findVersionContractErrors } from "../tools/check_version_contract";
import { normalizeDirectory } from "../tools/fix_line_endings";
import { createSourceArchive } from "../tools/package_source";
import { validateReleaseTag } from "../tools/release_contract";
import { repositoryRoot } from "../tools/workspace";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kept-tools-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(name: string, content: string): void {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), content);
}
const read = (name: string) => readFileSync(join(root, name), "utf8");

function writeWorkspace(version: string): void {
  write("Cargo.toml", `[workspace.package]\nversion = "${version}"\n\n[workspace.dependencies]\nx = { version = "9" }\n`);
  write("SPEC.md", `**Workspace package version:** \`${version}\`\n`);
  write("CHANGELOG.md", `# Changelog\n\n## [Unreleased]\n\n## [${version}]\n`);
}

test.each([".claude", ".agents", ".github"])("%s/skills links to the shared skills", (agent) => {
  // ถ้าล้มบน Windows ให้ดูวิธีเปิด symlink ใน CONTRIBUTING.md
  expect(realpathSync(join(repositoryRoot, agent, "skills"))).toBe(
    realpathSync(join(repositoryRoot, "skills")),
  );
});

test("link checker reports only missing local Markdown targets", () => {
  write("SPEC.md", "# spec\n");
  write(".agents/note.md", "[up](../SPEC.md#part) [gone](gone.md)\n");
  write("target/skip.md", "[missing](missing.md)\n");
  write("README.md", "[spec](SPEC.md) [missing](missing.md) ![image](none.png) [web](https://example.com) [here](#top)\n");
  expect(findBrokenLocalLinks(root)).toEqual([
    { source: ".agents/note.md", target: "gone.md" },
    { source: "README.md", target: "missing.md" },
  ]);
});

test("version checker requires workspace, changelog and spec to agree", () => {
  writeWorkspace("0.2.0");
  expect(findVersionContractErrors(root)).toEqual([]);
  write("SPEC.md", "**Workspace package version:** `0.1.0`\n");
  write("CHANGELOG.md", "## [0.1.0]\n");
  expect(findVersionContractErrors(root)).toEqual([
    "CHANGELOG.md does not contain release heading 0.2.0",
    "SPEC.md does not declare workspace version 0.2.0",
  ]);
});

test("note checker requires a number and a Thai reason", () => {
  write("crate/a/src/deep/lib.rs", "// NOTE-001: เหตุผล\n// NOTE: เหตุผล\n// NOTE-SEM-002: english\n");
  expect(findNoteCommentErrors(root).map((error) => error.split(" NOTE")[0])).toEqual([
    "crate/a/src/deep/lib.rs:2:",
    "crate/a/src/deep/lib.rs:3:",
  ]);
});

test("release contract requires a matching and strictly newer tag", () => {
  writeWorkspace("0.10.0");
  expect(validateReleaseTag(root, "v0.10.0", ["v0.9.0", "", "nightly"])).toBe("0.10.0");
  expect(() => validateReleaseTag(root, "v0.9.0", [])).toThrow("does not match");
  expect(() => validateReleaseTag(root, "v0.10.0", ["v0.10.0"])).toThrow("not greater");
  expect(() => validateReleaseTag(root, "v0.10.0", ["v0.9.0", "v0.11.0"])).toThrow("not greater");
  expect(() => validateReleaseTag(root, "release-0.10.0", [])).toThrow("must match");
});

describe("version updater", () => {
  for (const [requested, expected] of [["0.3.0", "0.3.0"], [undefined, "0.2.1"]] as const) {
    test(`writes ${expected} to every file`, () => {
      writeWorkspace("0.2.0");
      expect(updateVersion(root, requested)).toBe(expected);
      expect(read("Cargo.toml")).toContain(`version = "${expected}"`);
      expect(read("Cargo.toml")).toContain('x = { version = "9" }');
      expect(read("SPEC.md")).toContain(`\`${expected}\``);
      expect(read("CHANGELOG.md")).toMatch(new RegExp(`## \\[Unreleased\\]\\n\\n## \\[${expected}\\] - \\d{4}-\\d\\d-\\d\\d\\n`));
      expect(findVersionContractErrors(root)).toEqual([]);
    });
  }

  test("changes nothing when one file is malformed", () => {
    writeWorkspace("0.2.0");
    write("CHANGELOG.md", "# Changelog\n");
    expect(() => updateVersion(root)).toThrow("Unreleased");
    expect(read("Cargo.toml")).toContain('version = "0.2.0"');
  });
});

test("line ending fixer skips verified data and binary files", () => {
  write("src/a.rs", "ไทย\r\nb\r\n");
  write("data/raw.json", "a\r\n");
  write("binary.md", "\0\r\n");
  expect(normalizeDirectory(root, true)).toEqual([join(root, "src/a.rs")]);
  expect(read("src/a.rs")).toBe("ไทย\r\nb\r\n");
  normalizeDirectory(root, false);
  expect(read("src/a.rs")).toBe("ไทย\nb\n");
  expect(read("data/raw.json")).toBe("a\r\n");
});

test("source archives hold committed files only", () => {
  write(".gitignore", "target/\n");
  write(".learnings/ERRORS.md", "memory\n");
  write("research/source.md", "research\n");
  write("target/artifact", "build\n");
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: root });
  git("init", "-q");
  git("add", ".");
  expect(git("commit", "-qm", "x").success).toBe(true);
  write(".env", "SECRET=1\n");
  for (const extension of ["zip", "tar.gz"]) {
    createSourceArchive(root, join(root, `source.${extension}`));
  }
  const names = Bun.spawnSync(["tar", "-tzf", join(root, "source.tar.gz")]).stdout.toString().split("\n");
  expect(names).toContain("bl1nk-kept/.learnings/ERRORS.md");
  expect(names).toContain("bl1nk-kept/research/source.md");
  expect(names.some((name) => /kept\/(target|\.env)/.test(name))).toBe(false);
  const zip = readFileSync(join(root, "source.zip")).toString("latin1");
  expect(zip.startsWith("PK")).toBe(true);
  expect(zip).toContain("bl1nk-kept/research/source.md");
  expect(zip).not.toMatch(/kept\/(target|\.env)/);
});
