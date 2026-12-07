import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { run } from "../dist/process.mjs";

test("docs build includes both languages, versioned links and package manager examples", async () => {
  await run(process.execPath, ["scripts/docs.mjs"]);
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  const index = await readFile("docs/dist/index.html", "utf8");
  assert.match(index, /<h1>cf-stack documentation<\/h1>/);
  assert.match(index, /Project components/);
  assert.match(index, /CLI usage/);
  assert.match(index, /Supported configurations/);
  assert.doesNotMatch(
    index,
    /Small project\. Complete stack|Designed for humans and agents|No generator lock-in|agent-friendly/,
  );
  assert.match(index, /<script src="\/cf-stack\/docs\.js" defer><\/script>/);
  assert.doesNotMatch(index, /<script>/);
  assert.match(index, /aria-label="Documentation"/);
  assert.match(index, /<h2>Projects<\/h2>/);
  assert.match(index, /<h2>Guides<\/h2>/);
  assert.match(index, /<h2>Contributing<\/h2>/);
  assert.match(index, /Cache HTTP responses/);
  const cacheTutorial = await readFile("docs/dist/cache-api.html", "utf8");
  assert.match(cacheTutorial, /<details>/);
  assert.match(cacheTutorial, /<summary>Use a direct command instead<\/summary>/);
  assert.match(cacheTutorial, /<\/details>\n<p>Expected result:/);
  assert.doesNotMatch(cacheTutorial, /&lt;\/details&gt;/);
  const cacheTutorialZh = await readFile("docs/dist/zh-TW/cache-api.html", "utf8");
  assert.match(cacheTutorialZh, /<\/details>\n<p>預期結果：/);
  assert.doesNotMatch(cacheTutorialZh, /&lt;\/details&gt;/);
  const links = [...index.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  for (const link of links) {
    if (/^https?:/.test(link) || link.startsWith("#")) continue;
    const relative = link.startsWith("/cf-stack/") ? link.slice("/cf-stack/".length) : link;
    await access(resolve("docs/dist", relative || "index.html"));
  }
  await access(join("docs/dist", `v${pkg.version}/agents.html`));
  const archived = await readFile("docs/dist/v0.1.0/cli.html", "utf8");
  assert.match(archived, /Documentation · v0\.1\.0/);
  assert.doesNotMatch(archived, /<h2>Tutorials<\/h2>/);
  assert.doesNotMatch(archived, /(?:projects|worker-project|web-app-project|d1-project)\.html/);
  assert.doesNotMatch(archived, /--template|v0\.2\.0|templates\.html/);
  await access("docs/dist/v0.1.0/zh-TW/cli.html");
  const previous = await readFile("docs/dist/v0.2.0/templates.html", "utf8");
  assert.match(previous, /Documentation · v0\.2\.0/);
  assert.match(previous, /<td>React \+ Vite \+ TypeScript<\/td>/);
  assert.doesNotMatch(previous, /## Styling|src\/client\/style\.css/);
  await access("docs/dist/v0.2.0/zh-TW/templates.html");
  const pages = (await readdir("docs")).filter((file) => file.endsWith(".md"));
  const linkedPages = new Map();
  for (const versionPrefix of ["", `v${pkg.version}/`]) {
    for (const language of ["", "zh-TW/"]) {
      const projects = await readFile(
        join("docs/dist", versionPrefix, language, "projects.html"),
        "utf8",
      );
      for (const project of ["worker-project", "web-app-project", "d1-project", "cache-api"]) {
        assert.ok(projects.includes(`href="${project}.html"`), `project entry: ${project}`);
        const tutorial = await readFile(
          join("docs/dist", versionPrefix, language, `${project}.html`),
          "utf8",
        );
        assert.ok(tutorial.includes('href="projects.html"'), `return to projects: ${project}`);
        assert.doesNotMatch(tutorial, /&lt;\/details&gt;/);
        assert.equal(
          (tutorial.match(/<details(?:\s[^>]*)?>/g) ?? []).length,
          (tutorial.match(/<\/details>/g) ?? []).length,
          `balanced disclosure blocks: ${project}`,
        );
      }
      for (const page of pages) {
        const html = await readFile(
          join("docs/dist", versionPrefix, language, page.replace(/\.md$/, ".html")),
          "utf8",
        );
        assert.ok(html.includes(`<html lang="${language ? "zh-TW" : "en"}">`));
        assert.doesNotMatch(
          html,
          /<main[^>]*><div class="package-managers"/,
          "no page-level package manager selector",
        );
        assert.match(html, /class="skip-link" href="#main-content"/);
        assert.match(html, /<details class="mobile-nav">/);
        assert.match(html, /class="toc"/);
        assert.match(html, /href="https:\/\/www\.npmjs\.com\/package\/cf-stack">npm<\/a>/);
        assert.equal(
          (html.match(/class="copy-icon"[^>]*aria-hidden="true"/g) ?? []).length,
          (html.match(/class="code-block"/g) ?? []).length,
        );
        await access(
          join("docs/dist", versionPrefix, language, "fonts/inter-latin-wght-normal.woff2"),
        );
        await access(
          join(
            "docs/dist",
            versionPrefix,
            language,
            "fonts/jetbrains-mono-latin-wght-normal.woff2",
          ),
        );
        await access(join("docs/dist", versionPrefix, language, "fonts/Inter-LICENSE.txt"));
        await access(join("docs/dist", versionPrefix, language, "fonts/JetBrainsMono-LICENSE.txt"));
        const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
        assert.equal(new Set(ids).size, ids.length, "heading ids are unique");
        for (const [, anchor] of html.matchAll(/href="#([^"]+)"/g)) {
          assert.ok(ids.includes(decodeURIComponent(anchor)), `missing anchor: ${anchor}`);
        }
        assert.equal(
          (html.match(/class="code-block"/g) ?? []).length,
          (html.match(/data-copy-code /g) ?? []).length,
          "every fenced code block has a copy button",
        );
        assert.doesNotMatch(
          html,
          /Small project\. Complete stack|Native Workers\. Explicit infrastructure|unofficial Cloudflare toolkit/,
        );
        const pagePath = page === "index.md" ? "" : page.replace(/\.md$/, ".html");
        assert.ok(html.includes(`href="/cf-stack/${versionPrefix}${pagePath}"`));
        assert.ok(html.includes(`href="/cf-stack/${versionPrefix}zh-TW/${pagePath}"`));
        for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
          if (/^https?:/.test(url)) continue;
          const resolved = new URL(
            url,
            `https://docs.example/cf-stack/${versionPrefix}${language}${pagePath}`,
          );
          assert.ok(resolved.pathname.startsWith("/cf-stack/"));
          let path = resolved.pathname.slice("/cf-stack/".length);
          if (!path || path.endsWith("/")) path += "index.html";
          await access(resolve("docs/dist", path));
          if (resolved.hash && path.endsWith(".html")) {
            if (!linkedPages.has(path)) {
              linkedPages.set(path, await readFile(resolve("docs/dist", path), "utf8"));
            }
            const anchor = decodeURIComponent(resolved.hash.slice(1));
            assert.ok(linkedPages.get(path).includes(`id="${anchor}"`), `missing target: ${url}`);
          }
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
  assert.match(chinese, /class="code-toolbar".*data-select-manager="npm".*data-copy-code/);
  assert.match(chinese, /data-copy-label="複製" data-copied-label="已複製"/);
  const css = await readFile("docs/dist/style.css", "utf8");
  assert.match(css, /--accent: oklch\(68\.7% 0?\.208 38\.8\)/);
  assert.match(css, /--link: var\(--accent\)/);
  assert.doesNotMatch(css, /#175fba|#86b7ff/);
  assert.match(css, /font-family: "Inter Variable"/);
  assert.match(css, /font-family: "JetBrains Mono Variable"/);
  for (const [, declarations] of css.matchAll(/[^{}]*:hover[^{}]*\{([^{}]*)\}/g)) {
    assert.doesNotMatch(
      declarations,
      /(?:^|[;{])\s*color\s*:/,
      "hover preserves text and icon colors",
    );
  }
});

test("quick starts recommend OAuth and link to manual token fallback", async () => {
  for (const language of ["", "zh-TW/"]) {
    const guide = await readFile(join("docs", language, "getting-started.md"), "utf8");
    assert.match(guide, /gh auth login --scopes workflow\nnpx cf auth login --use-keyring/);
    assert.doesNotMatch(guide, /export CF_STACK_BOOTSTRAP_TOKEN|not reliably available/);
    assert.match(guide, /\]\(setup\.md\)/);
    const setup = await readFile(join("docs", language, "setup.md"), "utf8");
    assert.ok(
      setup.indexOf("npx cf auth login --use-keyring") <
        setup.indexOf("export CF_STACK_BOOTSTRAP_TOKEN"),
    );
    assert.match(setup, /account_api_tokens:create/);
  }
  const template = await readFile("templates/base/README.md", "utf8");
  assert.match(template, /npx cf auth login --use-keyring/);
  assert.match(template, /If setup reports missing account-token creation permissions/);
});
