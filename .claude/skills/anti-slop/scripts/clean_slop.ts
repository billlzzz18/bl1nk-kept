// NOTE-001: ลบหรือแทนวลีที่ AI ชอบใช้ ค่าเริ่มต้นแสดงตัวอย่างเท่านั้น ต้องใส่ --save หรือ --output จึงเขียนไฟล์
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";

type Rule = [pattern: RegExp, replacement: string];

// NOTE-002: ลำดับกลุ่มมีผล เพราะกลุ่มหลังทำงานกับข้อความที่กลุ่มก่อนแก้แล้ว
const RULES: Record<string, Rule[]> = {
  "Removed high-risk phrase": [
    [/\b(?:delve|dive deep) into\b/gi, ""],
    [/\bunpack\b(?! (?:the|a|an))/gi, "examine"],
    [/\bnavigate the complexit(?:y|ies) of\b/gi, "handle"],
    [/\bin the ever-evolving landscape of\b/gi, "in"],
    [/\bin today's fast-paced world,?\b/gi, ""],
    [/\bin today's digital age,?\b/gi, ""],
    [/\bat the end of the day,?\b/gi, "ultimately"],
    [/\bit's important to note that\b/gi, ""],
    [/\bit's worth noting that\b/gi, ""],
  ],
  "Simplified wordy phrase": [
    [/\bin order to\b/gi, "to"],
    [/\bdue to the fact that\b/gi, "because"],
    [/\bat this point in time\b/gi, "now"],
    [/\bfor the purpose of\b/gi, "for"],
    [/\bhas the ability to\b/gi, "can"],
    [/\bis able to\b/gi, "can"],
    [/\bin spite of the fact that\b/gi, "although"],
    [/\btake into consideration\b/gi, "consider"],
    [/\bmake a decision\b/gi, "decide"],
    [/\bconduct an investigation\b/gi, "investigate"],
    [/\bin the event that\b/gi, "if"],
    [/\bprior to\b/gi, "before"],
    [/\bsubsequent to\b/gi, "after"],
  ],
  "Removed meta-commentary": [
    [/In this (?:article|post|document|section|guide),? (?:we will|I will|we|I) .*?[.!]\s*/gi, ""],
    [/As we (?:explore|examine|discuss|delve into) .*?,?\s/gi, ""],
    [/Let's take a (?:closer )?look at .*?[.!]\s*/gi, ""],
    [/Now that we've covered .*?,?\s/gi, ""],
    [/Before we proceed,?\s.*?[.!]\s*/gi, ""],
  ],
  "Reduced hedging": [
    [/\bmay or may not\b/gi, "may"],
    [/\bcould potentially\b/gi, "could"],
    [/\bmight possibly\b/gi, "might"],
    [/\bit appears that\b/gi, ""],
    [/\bit seems that\b/gi, ""],
    [/\bone could argue that\b/gi, ""],
    [/\bsome might say that\b/gi, ""],
    [/\bto a certain extent,?\b/gi, ""],
    [/\bgenerally speaking,?\b/gi, ""],
  ],
  "Replaced buzzword": [
    [/\bleverag(?:e|ing)\b/gi, "use"],
    [/\butiliz(?:e|ing)\b/gi, "use"],
    [/\bsynergistic\b/gi, "cooperative"],
    [/\bparadigm shift\b/gi, "major change"],
    [/\bgame-changer\b/gi, "significant"],
    [/\bnext-generation\b/gi, "new"],
    [/\bworld-class\b/gi, "excellent"],
    [/\bbest-in-class\b/gi, "excellent"],
    [/\bcutting-edge\b/gi, "advanced"],
  ],
  "Fixed redundant qualifier": [
    [/\bcompletely finish(?:ed)?\b/gi, "finished"],
    [/\babsolutely essential\b/gi, "essential"],
    [/\b(?:totally|very) unique\b/gi, "unique"],
    [/\bpast history\b/gi, "history"],
    [/\bfuture plans\b/gi, "plans"],
    [/\bend result\b/gi, "result"],
    [/\bfinal outcome\b/gi, "outcome"],
  ],
  "Removed empty intensifier": [
    [/\b(?:really|very) important\b/gi, "important"],
    [/\bquite literally\b/gi, "literally"],
    [/\bactually,?\s(?!not|the|a)\b/gi, ""],
  ],
};
const AGGRESSIVE_RULES: Rule[] = [
  [/^(?:However|Furthermore|Moreover),\s/gm, ""],
  [/\bIt is (?:important|crucial|essential|vital) (?:that|to)\b/gi, ""],
];

function normalizeSpacing(text: string): string {
  return text
    .replace(/ {2,}/g, " ")
    .replace(/ +([.,;:!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/([.!?])\s+([a-z])/g, (_, mark, letter) => `${mark} ${letter.toUpperCase()}`)
    .replace(/,\s*,/g, ",")
    .trim();
}

export function cleanSlop(text: string, aggressive = false) {
  const changes: Record<string, number> = {};
  let cleaned = text;
  const groups = Object.entries(RULES);
  if (aggressive) groups.push(["Applied aggressive cleanup", AGGRESSIVE_RULES]);
  for (const [label, rules] of groups) {
    for (const [pattern, replacement] of rules) {
      const next = cleaned.replace(pattern, replacement);
      if (next !== cleaned) changes[label] = (changes[label] ?? 0) + 1;
      cleaned = next;
    }
  }
  return { cleaned: normalizeSpacing(cleaned), changes };
}

function printChanges(changes: Record<string, number>): void {
  const total = Object.values(changes).reduce((sum, count) => sum + count, 0);
  console.log(`\n📊 Changes made: ${total}`);
  for (const [label, count] of Object.entries(changes)) console.log(`  • ${label}: ${count} instance(s)`);
}

function preview(path: string, original: string, cleaned: string): void {
  const rule = "=".repeat(70);
  console.log(`\n${rule}\nPreview of changes for: ${basename(path)}\n${rule}\n`);
  const after = cleaned.split("\n");
  const changed = original
    .split("\n")
    .map((before, index) => ({ line: index + 1, before, after: after[index] ?? "" }))
    .filter((pair) => pair.before !== pair.after);
  for (const pair of changed.slice(0, 10)) {
    console.log(`Line ${pair.line}:\n  - ${pair.before.slice(0, 80)}\n  + ${pair.after.slice(0, 80)}\n`);
  }
  if (changed.length > 10) console.log("... and more changes (showing first 10)");
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      save: { type: "boolean" },
      output: { type: "string" },
      aggressive: { type: "boolean" },
      preview: { type: "boolean" },
    },
    allowPositionals: true,
  });
  const path = positionals[0];
  if (!path || !existsSync(path)) {
    console.error(
      path
        ? `Error: File '${path}' not found`
        : "Usage: bun clean_slop.ts <file> [--save | --output FILE] [--aggressive]\nWithout --save or --output, only previews the changes.",
    );
    process.exitCode = 1;
  } else {
    const original = readFileSync(path, "utf8");
    const { cleaned, changes } = cleanSlop(original, values.aggressive);
    if (values.output || values.save) {
      const output = values.output ?? path;
      if (!values.output) {
        renameSync(path, `${path}.backup`);
        console.log(`✅ Created backup: ${path}.backup`);
      }
      writeFileSync(output, cleaned);
      console.log(`✅ Saved cleaned text to: ${output}`);
      printChanges(changes);
    } else if (cleaned === original) {
      console.log("✅ No changes needed - text is already clean!");
    } else {
      preview(path, original, cleaned);
      printChanges(changes);
      console.log("\nRun with --save to apply changes");
    }
  }
}
