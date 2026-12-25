import { readText, repositoryRoot, workspaceVersion } from "./workspace";

export function findVersionContractErrors(root: string): string[] {
  const version = workspaceVersion(root);
  const errors: string[] = [];
  if (!readText(root, "CHANGELOG.md").split(/\r?\n/).some((line) => line.startsWith(`## [${version}]`))) {
    errors.push(`CHANGELOG.md does not contain release heading ${version}`);
  }
  if (!readText(root, "SPEC.md").includes(`**Workspace package version:** \`${version}\``)) {
    errors.push(`SPEC.md does not declare workspace version ${version}`);
  }
  return errors;
}

if (import.meta.main) {
  const errors = findVersionContractErrors(repositoryRoot);
  console.log(
    errors.length === 0
      ? `version-contract=passed version=${workspaceVersion(repositoryRoot)}`
      : errors.join("\n"),
  );
  process.exitCode = errors.length === 0 ? 0 : 1;
}
