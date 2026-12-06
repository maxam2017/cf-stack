import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/** Extract the notes for one version from docs/release.md. */
export function extractReleaseNotes(source, version) {
  const heading = `## ${version}`;
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) throw new Error(`Missing ${heading} in docs/release.md`);
  const next = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  const body = lines
    .slice(start + 1, next === -1 ? lines.length : next)
    .join("\n")
    .trim();
  if (!body) throw new Error(`${heading} has no release notes`);
  return body;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL("../", import.meta.url);
  const pkg = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
  const source = await readFile(new URL("docs/release.md", root), "utf8");
  process.stdout.write(`${extractReleaseNotes(source, pkg.version)}\n`);
}
