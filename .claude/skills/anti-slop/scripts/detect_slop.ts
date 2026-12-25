// NOTE-001: ตรวจข้อความหารูปแบบที่ AI ชอบเขียน แล้วให้คะแนน 0-100 (ยิ่งสูงยิ่งแย่)
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";

type Finding = { line: number; text: string; match: string };

const PATTERNS = {
  highRisk: [
    "delve into",
    "dive deep into",
    "unpack",
    "navigate the complexit(?:y|ies)",
    "in the ever-evolving landscape",
    "in today's fast-paced world",
    "in today's digital age",
    "at the end of the day",
    "it'?s important to note that",
    "it'?s worth noting that",
  ],
  mediumRisk: [
    "however,? it is important to",
    "furthermore",
    "moreover",
    "in essence",
    "essentially",
    "fundamentally",
    "ultimately",
    "that being said",
  ],
  buzzwords: [
    "synergistic",
    "holistic approach",
    "paradigm shift",
    "game-changer",
    "revolutionary",
    "cutting-edge",
    "next-generation",
    "world-class",
    "best-in-class",
    "leverage",
    "utilize",
    "empower",
    "unlock potential",
    "drive innovation",
  ],
  metaCommentary: [
    "in this (?:article|post|document|section)",
    "as we (?:explore|examine|discuss|delve)",
    "let'?s take a (?:closer )?look",
    "now that we'?ve covered",
    "before we proceed",
    "it'?s crucial to understand",
  ],
  hedging: [
    "may or may not",
    "could potentially",
    "might possibly",
    "it appears that",
    "it seems that",
    "one could argue",
    "some might say",
    "to a certain extent",
    "generally speaking",
  ],
};
const WEIGHTS = { highRisk: 15, mediumRisk: 8, buzzwords: 5, metaCommentary: 10, hedging: 6 };
type Category = keyof typeof PATTERNS;

const TRANSITION =
  /^(?:however|furthermore|moreover|additionally|nevertheless|consequently|therefore)/i;

export function detectSlop(text: string) {
  const lines = text.split(/\r?\n/);
  const find = (category: Category): Finding[] =>
    lines.flatMap((line, index) =>
      PATTERNS[category].flatMap((pattern) =>
        [...line.matchAll(new RegExp(pattern, "gi"))].map((match) => ({
          line: index + 1,
          text: line.trim(),
          match: match[0],
        })),
      ),
    );
  const findings = Object.fromEntries(
    Object.keys(PATTERNS).map((category) => [category, find(category as Category)]),
  ) as Record<Category, Finding[]>;

  const structure: string[] = [];
  if (/in this .+ (?:will|we)/i.test(lines.slice(0, 5).join(" "))) {
    structure.push("Opening meta-commentary: Document starts with meta-commentary instead of content");
  }
  const paragraphs = lines.map((line) => line.trim()).filter(Boolean);
  const transitions = paragraphs.filter((line) => TRANSITION.test(line)).length / paragraphs.length;
  if (transitions > 0.3) {
    structure.push(
      `Excessive transitions: ${Math.round(transitions * 100)}% of paragraphs start with transition words`,
    );
  }

  const words = text.split(/\s+/).filter(Boolean).length;
  const raw =
    structure.length * 20 +
    Object.entries(WEIGHTS).reduce(
      (total, [category, weight]) => total + findings[category as Category].length * weight,
      0,
    );
  // NOTE-002: คิดคะแนนต่อ 1,000 คำ เพื่อให้เทียบเอกสารสั้นกับยาวได้
  const score = words === 0 ? 0 : Math.min(Math.floor((raw / words) * 1000), 100);
  return { findings, structure, score };
}

function summary(score: number): string {
  if (score < 20) return "✅ Low slop detected - Writing appears authentic and purposeful";
  if (score < 40) return "⚠️  Moderate slop detected - Some generic patterns present";
  if (score < 60) return "🚨 High slop detected - Many AI-generated patterns found";
  return "💀 Severe slop detected - Document heavily relies on generic AI patterns";
}

function printReport(path: string, verbose: boolean): void {
  const { findings, structure, score } = detectSlop(readFileSync(path, "utf8"));
  const { highRisk, buzzwords, metaCommentary, hedging } = findings;
  const list = (items: Finding[], limit: number, format: (item: Finding) => string) => {
    const shown = verbose ? items : items.slice(0, limit);
    for (const item of shown) console.log(`  Line ${item.line}: ${format(item)}`);
    if (items.length > shown.length) console.log(`  ... and ${items.length - shown.length} more`);
    console.log();
  };

  const rule = "=".repeat(70);
  console.log(`\n${rule}\nAI Slop Detection Report: ${basename(path)}\n${rule}\n`);
  console.log(`Overall Slop Score: ${score}/100\nAssessment: ${summary(score)}\n`);
  if (highRisk.length) {
    console.log(`🔴 HIGH-RISK PHRASES (${highRisk.length} found):`);
    list(highRisk, 5, ({ match, text }) => `'${match}' in: ${text.slice(0, 60)}...`);
  }
  if (buzzwords.length) {
    console.log(`📢 BUZZWORDS & JARGON (${buzzwords.length} found):`);
    list(buzzwords, 10, ({ match }) => `'${match}'`);
  }
  if (metaCommentary.length) {
    console.log(`📝 META-COMMENTARY (${metaCommentary.length} found):`);
    list(metaCommentary, 3, ({ text }) => `${text.slice(0, 70)}...`);
  }
  if (structure.length) {
    console.log(`🏗️  STRUCTURAL ISSUES:\n${structure.map((issue) => `  • ${issue}`).join("\n")}\n`);
  }
  if (hedging.length) {
    console.log(`🤔 EXCESSIVE HEDGING (${hedging.length} found):`);
    list(hedging, 5, ({ match }) => `'${match}'`);
  }
  if (score > 20) {
    const advice = [
      [highRisk, "Replace high-risk phrases with direct, specific language"],
      [buzzwords, "Remove buzzwords and use concrete, specific terms"],
      [metaCommentary, "Delete meta-commentary; lead with actual content"],
      [hedging, "Reduce hedging; be direct and confident in statements"],
      [structure, "Restructure document to avoid generic AI patterns"],
    ] as const;
    console.log("💡 RECOMMENDATIONS:");
    for (const [found, text] of advice) if (found.length) console.log(`  • ${text}`);
    console.log();
  }
}

if (import.meta.main) {
  const [path, ...options] = Bun.argv.slice(2);
  if (!path || !existsSync(path)) {
    console.error(path ? `Error: File '${path}' not found` : "Usage: bun detect_slop.ts <file> [--verbose]");
    process.exitCode = 1;
  } else {
    printReport(path, options.includes("--verbose") || options.includes("-v"));
  }
}
