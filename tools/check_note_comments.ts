import { findFiles, readText, repositoryRoot } from "./workspace";

const NOTE = /\/\/\s*NOTE\b/;
// NOTE-001: รูปแบบมาตรฐานคือ NOTE-001: หรือ NOTE-PREFIX-001: ตามด้วยเหตุผลภาษาไทย
const VALID_NOTE = /\/\/\s*NOTE-(?:[A-Z0-9]+-)?[0-9]{3}:/;
const THAI = /[฀-๿]/;

export function findNoteCommentErrors(root: string): string[] {
  return findFiles(root, "crate/*/src/**/*.rs").flatMap((path) =>
    readText(root, path)
      .split(/\r?\n/)
      .flatMap((line, index) => {
        const text = line.trim();
        if (!NOTE.test(text)) return [];
        if (!VALID_NOTE.test(text)) {
          return [`${path}:${index + 1}: NOTE comment does not match standard '// NOTE-xxx:': ${text}`];
        }
        return THAI.test(text)
          ? []
          : [`${path}:${index + 1}: NOTE comment rationale must be in Thai: ${text}`];
      }),
  );
}

if (import.meta.main) {
  const errors = findNoteCommentErrors(repositoryRoot);
  console.log(errors.length === 0 ? "note-comments=passed" : errors.join("\n"));
  process.exitCode = errors.length === 0 ? 0 : 1;
}
