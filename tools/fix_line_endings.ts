// NOTE-001: แปลง CRLF เป็น LF หลัง checkout บน Windows เพื่อให้ `cargo fmt --check` และ git diff สะอาด
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const EXTENSIONS = new Set([
  ".rs", ".toml", ".md", ".json", ".yml", ".yaml", ".ts", ".sh", ".cmd", ".ps1",
]);
const FILE_NAMES = new Set(["Justfile", ".gitignore", ".gitattributes"]);
// NOTE-002: data เป็นไฟล์ต้นทางที่ตรวจด้วย checksum ห้ามแก้แม้แต่ byte เดียว
const IGNORED_DIRECTORIES = new Set([
  ".git", "target", "data", ".claude", ".headroom", "codeql-db", "node_modules",
]);

function* sourceFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name)) yield* sourceFiles(path);
    } else if (
      entry.isFile() &&
      (EXTENSIONS.has(extname(path).toLowerCase()) || FILE_NAMES.has(basename(path)))
    ) {
      yield path;
    }
  }
}

export function normalizeDirectory(root: string, checkOnly: boolean): string[] {
  const changed: string[] = [];
  for (const path of sourceFiles(root)) {
    const data = readFileSync(path);
    if (!data.includes("\r\n") || data.subarray(0, 1024).includes(0)) continue;
    changed.push(path);
    if (!checkOnly) {
      writeFileSync(path, Buffer.from(data.toString("latin1").replaceAll("\r\n", "\n"), "latin1"));
    }
  }
  return changed;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    options: { check: { type: "boolean", default: false } },
    allowPositionals: true,
  });
  const changed = normalizeDirectory(resolve(positionals[0] ?? "."), values.check);
  for (const path of changed) console.log(`${values.check ? "CRLF line endings" : "Normalized"}: ${path}`);
  if (!values.check) console.log(`Done. Normalized ${changed.length} file(s) to LF.`);
  else if (changed.length === 0) console.log("All source files have LF line endings.");
  else {
    console.log(`Found ${changed.length} file(s) with CRLF line endings.`);
    process.exitCode = 1;
  }
}
