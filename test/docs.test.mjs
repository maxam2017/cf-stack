import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { resolve, join } from "node:path";
import { run } from "../src/process.mjs";

test("docs build contains all internal links and a version snapshot without client JS", async () => {
  await run(process.execPath, ["scripts/docs.mjs"]);
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  const index = await readFile("docs/dist/index.html", "utf8");
  assert.match(index, /Small project\. Complete stack/);
  assert.doesNotMatch(index, /<script/);
  assert.match(index, /aria-label="Documentation"/);
  const links = [...index.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  for (const link of links) {
    if (/^https?:/.test(link)) continue;
    const relative = link.startsWith("/cf-stack/") ? link.slice("/cf-stack/".length) : link;
    await access(resolve("docs/dist", relative || "index.html"));
  }
  await access(join("docs/dist", `v${pkg.version}/agents.html`));
});
