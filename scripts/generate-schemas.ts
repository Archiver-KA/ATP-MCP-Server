/**
 * Generates the published tool schemas into schemas/tools/.
 *
 *   node --experimental-strip-types scripts/generate-schemas.ts          # write
 *   node --experimental-strip-types scripts/generate-schemas.ts --check  # fail if committed files differ
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PUBLISHED_DIR, diffPublishedFiles, renderPublishedFiles } from "../src/tools/published.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Files in schemas/tools/ that this generator owns (README.md and other docs are left alone). */
function generatedFilesOnDisk(): string[] {
  let names: string[];
  try {
    names = readdirSync(join(root, PUBLISHED_DIR));
  } catch {
    return [];
  }
  return names.filter((n) => n.endsWith(".json") || n === "CATALOG.sha256").map((n) => `${PUBLISHED_DIR}/${n}`);
}

function readOrUndefined(relativePath: string): string | undefined {
  try {
    return readFileSync(join(root, relativePath), "utf8");
  } catch {
    return undefined;
  }
}

const check = process.argv.includes("--check");
if (check) {
  const problems = diffPublishedFiles(readOrUndefined, generatedFilesOnDisk());
  if (problems.length > 0) {
    process.stderr.write(`Published tool schemas are out of date:\n${problems.join("\n")}\nRun: npm run schemas:generate\n`);
    process.exit(1);
  }
  process.stdout.write("schemas/tools is up to date\n");
} else {
  const { files, catalogSha256 } = renderPublishedFiles();
  mkdirSync(join(root, PUBLISHED_DIR), { recursive: true });
  for (const [path, content] of files) writeFileSync(join(root, path), content, "utf8");
  process.stdout.write(`wrote ${files.size} files; catalog sha256 ${catalogSha256}\n`);
}
