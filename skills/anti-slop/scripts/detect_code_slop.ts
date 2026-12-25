// NOTE-001: ตรวจโค้ด Rust หารูปแบบที่ AI ชอบเขียนเกินจำเป็น ใช้ tree-sitter อ่านโครงสร้างจริง
// NOTE-002: Bun ติดตั้งสอง package นี้ให้เองครั้งแรกที่รัน ไม่ต้องมี package.json
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { Language, type Node, Parser } from "web-tree-sitter@0.25.10";
import rustGrammar from "tree-sitter-rust@0.24.0/tree-sitter-rust.wasm" with { type: "file" };

type Confidence = "high" | "medium" | "low";
type Finding = {
  line?: number;
  detail: string;
  confidence: Confidence;
  savings: string;
  action: string;
  weight: number;
};

const OBVIOUS_COMMENTS = [
  /\/\/\s*(create|initialize|set up|get|return|print|loop|iterate|check|if|else|match)\b/i,
  /\/\/\s*(this function|this method|this struct|this enum|this trait)\b/i,
  /\/\/\s*(adds?|removes?|updates?|deletes?|creates?|returns?)\s+the\b/i,
  /\/\/\s*(constructor|getter|setter)/i,
  /\/\/\s*(TODO|FIXME):?\s*$/i,
];
const VERBOSE_CODE: [RegExp, Confidence, string][] = [
  [
    /let\s+\w+\s*:\s*(?:Vec|HashMap|String|Option|Result|Box|Rc|Arc|Cell|RefCell)\s*=/,
    "high",
    "1 line, let inference work",
  ],
  [/\.clone\(\)\s*;/, "medium", "1 line, remove clone if ownership allows"],
  [/if\s+!?\w+\s*==\s*(?:true|false)\b/, "high", "1 line, simplify boolean expression"],
  [/\.unwrap\(\)\s*;/, "high", "1 line, replace with ? or expect()"],
  [/^let\s+_\w+\s*=/, "medium", "1 line, remove unused binding"],
];
const NESTING = new Set(["if_expression", "match_arm", "loop_expression", "while_expression"]);

function lineFindings(lines: string[]): Finding[] {
  return lines.flatMap((line, index) => {
    const text = line.trim();
    const at = { line: index + 1, detail: text };
    const findings: Finding[] = [];
    const isComment = text.startsWith("//") && !/^\/\/[/!]/.test(text);
    if (isComment && OBVIOUS_COMMENTS.some((pattern) => pattern.test(text))) {
      findings.push({ ...at, confidence: "high", savings: "1 line, 0 logic change", action: "delete", weight: 12 });
    }
    for (const [pattern, confidence, savings] of VERBOSE_CODE) {
      if (pattern.test(text)) {
        findings.push({ ...at, confidence, savings, action: confidence === "high" ? "delete" : "review", weight: 8 });
      }
    }
    return findings;
  });
}

function structureFindings(root: Node): Finding[] {
  const findings: Finding[] = [];
  const review = { confidence: "medium" as const, action: "review" };
  const traitImplementations = new Map<string, number>();
  let implementations = 0;

  const visit = (node: Node, depth: number): void => {
    const line = node.startPosition.row + 1;
    if (node.type === "function_item") {
      const length = node.endPosition.row - node.startPosition.row;
      if (length > 80) {
        const name = node.childForFieldName("name")?.text ?? "<unknown>";
        findings.push({
          ...review,
          line,
          detail: `Function '${name}' is ${length} lines (>80)`,
          savings: `~${length - 40} lines if extracted into sub-functions`,
          weight: 15,
        });
      }
    }
    if (NESTING.has(node.type)) {
      depth += 1;
      if (depth > 4) {
        findings.push({
          ...review,
          line,
          detail: `Nesting depth ${depth} (>4) at line ${line}`,
          savings: "~5-10 lines with early returns",
          weight: 10,
        });
      }
    }
    if (node.type === "impl_item") {
      implementations += 1;
      const name = node.childForFieldName("trait")?.text;
      if (name) traitImplementations.set(name, (traitImplementations.get(name) ?? 0) + 1);
    }
    for (const child of node.children) if (child) visit(child, depth);
  };
  visit(root, 0);

  if (implementations > 10) {
    findings.push({
      detail: `${implementations} impl blocks — consider consolidating`,
      confidence: "low",
      savings: "varies — review each impl",
      action: "info",
      weight: 10,
    });
  }
  // NOTE-003: นับเฉพาะ trait ที่ประกาศในไฟล์นี้ เพราะ impl ของ trait ภายนอกอย่าง Display มีตัวเดียวเป็นเรื่องปกติ
  for (const trait of root.descendantsOfType("trait_item")) {
    const name = trait?.childForFieldName("name")?.text;
    if (name && traitImplementations.get(name) === 1) {
      findings.push({
        ...review,
        detail: `Trait '${name}' has only 1 impl — possibly over-abstracted`,
        savings: "~5-15 lines if trait removed",
        weight: 10,
      });
    }
  }
  return findings;
}

export async function detectCodeSlop(source: string) {
  await Parser.init();
  const parser = new Parser();
  parser.setLanguage(await Language.load(rustGrammar));
  const tree = parser.parse(source);
  if (!tree) throw new Error("tree-sitter could not parse the file");

  const lines = source.trimEnd().split(/\r?\n/);
  const findings = [...lineFindings(lines), ...structureFindings(tree.rootNode)];
  const comments = lines.filter((line) => line.trim().startsWith("//")).length;
  const code = lines.length - comments;
  if (code > 0 && comments / code > 0.5) {
    findings.push({
      detail: `Comment ratio ${Math.round((comments / code) * 100)}% (>50%) — too many comments`,
      confidence: "medium",
      savings: "varies — remove comments that restate the code",
      action: "review",
      weight: 20,
    });
  }
  const weight = findings.reduce((total, finding) => total + finding.weight, 0);
  return { findings, score: Math.min(Math.floor((weight / lines.length) * 100), 100) };
}

function summary(score: number): string {
  if (score < 15) return "✅ Clean — code appears intentional and well-structured";
  if (score < 30) return "⚠️  Moderate slop — some AI-generated patterns detected";
  if (score < 50) return "🚨 High slop — many generic patterns found";
  return "💀 Severe slop — code heavily relies on AI patterns";
}

if (import.meta.main) {
  const [path, ...options] = Bun.argv.slice(2);
  if (!path || !existsSync(path)) {
    console.error(path ? `Error: '${path}' not found` : "Usage: bun detect_code_slop.ts <file.rs> [--verbose]");
    process.exit(1);
  }
  const verbose = options.includes("--verbose") || options.includes("-v");
  const { findings, score } = await detectCodeSlop(readFileSync(path, "utf8"));
  const rule = "=".repeat(70);
  console.log(`\n${rule}\nRust Code Slop Detection: ${basename(path)}\n${rule}\n`);
  console.log(`Score: ${score}/100 — ${summary(score)}\n`);
  for (const [title, confidence] of [
    ["🔴 DEFINITE SLOP", "high"],
    ["🟡 SUSPICIOUS", "medium"],
    ["ℹ️  INFO", "low"],
  ]) {
    const group = findings.filter((finding) => finding.confidence === confidence);
    if (group.length === 0) continue;
    const shown = verbose ? group : group.slice(0, 10);
    console.log(`${title} (${group.length} found):`);
    for (const { line, detail, savings, action } of shown) {
      console.log(`  ${line ? `Line ${line}: ` : ""}${detail.slice(0, 80)}\n    Savings: ${savings}\n    Action: ${action}`);
    }
    if (group.length > shown.length) console.log(`  ... and ${group.length - shown.length} more`);
    console.log();
  }
}
