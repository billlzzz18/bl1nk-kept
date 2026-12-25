import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { repositoryRoot, workspaceVersion } from "./workspace";

const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** Returns the version of `tag`, or throws when the tag must not be released. */
export function validateReleaseTag(root: string, tag: string, existingTags: string[]): string {
  if (!TAG.test(tag)) throw new Error(`release tag must match vX.Y.Z: ${tag}`);
  const version = tag.slice(1);
  const manifestVersion = workspaceVersion(root);
  if (version !== manifestVersion) {
    throw new Error(`tag ${tag} does not match workspace version ${manifestVersion}`);
  }
  const released = existingTags.map((existing) => existing.trim()).filter((existing) => TAG.test(existing));
  const blocking = released.find((existing) => Bun.semver.order(version, existing.slice(1)) <= 0);
  if (blocking) throw new Error(`release version ${version} is not greater than existing ${blocking}`);
  return version;
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: { tag: { type: "string" }, "existing-tags-file": { type: "string" } },
  });
  const { tag, "existing-tags-file": tagsFile } = values;
  try {
    if (!tag || !tagsFile) throw new Error("--tag and --existing-tags-file are required");
    const version = validateReleaseTag(repositoryRoot, tag, readFileSync(tagsFile, "utf8").split("\n"));
    console.log(`release-contract=passed tag=${tag} version=${version}`);
  } catch (error) {
    console.log(`release-contract=failed error=${(error as Error).message}`);
    process.exitCode = 1;
  }
}
