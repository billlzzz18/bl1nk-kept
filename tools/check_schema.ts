import { readText, repositoryRoot } from "./workspace";

const exported = Bun.spawnSync(
  ["cargo", "run", "-q", "-p", "kept-core", "--example", "export_schema"],
  { cwd: repositoryRoot, stderr: "inherit" },
);
const normalize = (text: string) => text.replaceAll("\r\n", "\n").trim();
const passed =
  exported.success &&
  normalize(exported.stdout.toString()) ===
    normalize(readText(repositoryRoot, "schema/keyword-registry.schema.json"));

console.log(passed ? "schema=passed" : "schema=failed; to update the schema, run just schema");
process.exitCode = passed ? 0 : 1;
