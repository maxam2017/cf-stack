import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { run } from "../src/process.mjs";

test("docs build includes both languages, versioned links and package manager examples", async () => {
  await run(process.execPath, ["scripts/docs.mjs"]);
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  const index = await readFile("docs/dist/index.html", "utf8");
  assert.match(index, /<h1>cf-stack documentation<\/h1>/);
  assert.match(index, /Project components/);
  assert.match(index, /CLI usage/);
  assert.match(index, /Supported configurations/);
  assert.doesNotMatch(index, /Small project\. Complete stack|Designed for humans and agents|No generator lock-in|agent-friendly/);
  assert.match(index, /<script src="\/cf-stack\/docs\.js" defer><\/script>/);
  assert.doesNotMatch(index, /<script>/);
  assert.match(index, /aria-label="Documentation"/);
  const links = [...index.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  for (const link of links) {
    if (/^https?:/.test(link)) continue;
    const relative = link.startsWith("/cf-stack/") ? link.slice("/cf-stack/".length) : link;
    await access(resolve("docs/dist", relative || "index.html"));
  }
  await access(join("docs/dist", `v${pkg.version}/agents.html`));
  const pages = (await readdir("docs")).filter((file) => file.endsWith(".md"));
  for (const versionPrefix of ["", `v${pkg.version}/`]) {
    for (const language of ["", "zh-TW/"]) {
      for (const page of pages) {
        const html = await readFile(join("docs/dist", versionPrefix, language,
          page.replace(/\.md$/, ".html")), "utf8");
        assert.ok(html.includes(`<html lang="${language ? "zh-TW" : "en"}">`));
        assert.doesNotMatch(html, /Small project\. Complete stack|Native Workers\. Explicit infrastructure|unofficial Cloudflare toolkit/);
        const pagePath = page === "index.md" ? "" : page.replace(/\.md$/, ".html");
        assert.ok(html.includes(`href="/cf-stack/${versionPrefix}${pagePath}"`));
        assert.ok(html.includes(`href="/cf-stack/${versionPrefix}zh-TW/${pagePath}"`));
        for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
          if (/^https?:/.test(url)) continue;
          const resolved = new URL(url, `https://docs.example/cf-stack/${versionPrefix}${language}${pagePath}`);
          assert.ok(resolved.pathname.startsWith("/cf-stack/"));
          let path = resolved.pathname.slice("/cf-stack/".length);
          if (!path || path.endsWith("/")) path += "index.html";
          await access(resolve("docs/dist", path));
        }
      }
    }
  }
  const chinese = await readFile("docs/dist/zh-TW/index.html", "utf8");
  assert.match(chinese, /<h1>cf-stack 使用文件<\/h1>/);
  assert.match(chinese, /aria-label="文件導覽"/);
  assert.match(chinese, /套件管理工具/);
  for (const manager of ["npm", "pnpm", "yarn", "bun"]) {
    assert.ok(index.includes(`data-select-manager="${manager}"`));
    assert.ok(chinese.includes(`data-package-manager="${manager}"`));
  }
  assert.match(chinese, /pnpm dlx cf-stack create/);
  assert.match(chinese, /yarn dlx cf-stack create/);
  assert.match(chinese, /bunx cf-stack create/);
});
