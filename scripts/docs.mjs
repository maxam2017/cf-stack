import MarkdownIt from "markdown-it";
import { readFile, writeFile, mkdir, stat, cp, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { convertCommands, packageManagers } from "./docs-package-managers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = join(root, "docs");
const output = join(source, "dist");
const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const base = process.env.DOCS_BASE ?? "/cf-stack/";
if (!/^\/[a-zA-Z0-9/_-]*\/$/.test(base) && base !== "/")
  throw new Error("DOCS_BASE must be an absolute path ending with /");
const pages = [
  ["index", "Overview", "start"],
  ["getting-started", "Quick start", "start"],
  ["how-it-works", "How cf-stack works", "start"],
  ["projects", "Choose a project", "projects"],
  ["worker-project", "Build a JSON API", "projects"],
  ["web-app-project", "Build an SSR web app", "projects"],
  ["d1-project", "Build a D1 notes API", "projects"],
  ["cache-api", "Cache HTTP responses", "projects"],
  ["tutorial", "Deploy with encrypted secrets", "projects"],
  ["environment", "Manage environment & secrets", "guides"],
  ["setup", "Set up cloud deployment", "guides"],
  ["staging", "Deploy to staging", "guides"],
  ["preview", "Preview a pull request", "guides"],
  ["templates", "Templates", "reference"],
  ["cli", "CLI reference", "reference"],
  ["resources", "Resources & migrations", "reference"],
  ["agents", "For agents", "reference"],
  ["production-guard", "Production coordination", "operations"],
  ["state", "Terraform state", "operations"],
  ["destructive-changes", "Destructive changes", "operations"],
  ["troubleshooting", "Troubleshooting", "operations"],
  ["security", "Security & costs", "operations"],
  ["release", "Release checklist", "contributing"],
];
const sectionIds = ["start", "projects", "guides", "reference", "operations", "contributing"];
const locales = [
  {
    lang: "en",
    prefix: "",
    label: "English",
    titles: pages.map(([, title]) => title),
    description:
      "Documentation for cf-stack, a CLI for creating TypeScript Cloudflare Workers projects with Terraform and GitHub Actions.",
    navigation: "Documentation",
    sections: ["Start here", "Projects", "Guides", "Reference", "Operations", "Contributing"],
    versionLabel: "Documentation",
    managerLabel: "Package manager",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Copy failed. Select the code and copy it manually.",
    onThisPage: "On this page",
    skip: "Skip to content",
    footer: (version) => `Documentation for cf-stack ${version}.`,
  },
  {
    lang: "zh-TW",
    prefix: "zh-TW/",
    label: "繁體中文",
    titles: [
      "概覽",
      "快速開始",
      "cf-stack 如何運作",
      "選擇實作專案",
      "建立 JSON API",
      "建立 SSR 網站",
      "建立 D1 筆記 API",
      "快取 HTTP 回應",
      "部署與加密 secrets",
      "管理環境變數與 secrets",
      "設定雲端部署",
      "部署至 staging",
      "預覽 Pull Request",
      "專案範本",
      "CLI 參考",
      "資源與資料庫遷移",
      "代理程式操作",
      "正式環境協調",
      "Terraform 狀態",
      "破壞性變更",
      "疑難排解",
      "安全與費用",
      "發佈檢查清單",
    ],
    description:
      "cf-stack 使用文件：透過 CLI 建立 TypeScript Cloudflare Workers 專案，使用 Terraform 管理資源並以 GitHub Actions 部署。",
    navigation: "文件導覽",
    sections: ["開始使用", "實作專案", "操作指南", "參考資料", "維運", "參與開發"],
    versionLabel: "使用文件",
    managerLabel: "套件管理工具",
    copy: "複製",
    copied: "已複製",
    copyFailed: "無法複製，請選取程式碼後手動複製。",
    onThisPage: "本頁內容",
    skip: "跳至主要內容",
    footer: (version) => `cf-stack ${version} 使用文件。`,
  },
];
const md = new MarkdownIt({ html: true, linkify: true });
const escape = (text) => md.utils.escapeHtml(text);
md.renderer.rules.html_block = (tokens, index) => {
  const content = tokens[index].content;
  if (/^<\/details>\n?$/.test(content)) return "</details>\n";
  const details = content.match(/^<details>\n(?:<summary>([^<]*)<\/summary>\n)?$/);
  if (details)
    return `<details>\n${details[1] === undefined ? "" : `<summary>${escape(details[1])}</summary>\n`}`;
  const summary = content.match(/^<summary>([^<]*)<\/summary>\n?$/);
  if (summary) return `<summary>${escape(summary[1])}</summary>\n`;
  return escape(content);
};
md.renderer.rules.html_inline = (tokens, index) => escape(tokens[index].content);
md.renderer.rules.heading_close = (tokens, index, options, env, renderer) => {
  const anchor = tokens[index].meta?.anchor;
  return (
    (anchor
      ? `<a class="heading-anchor" href="#${encodeURIComponent(anchor)}" aria-label="${escape(tokens[index].meta.text)}">#</a>`
      : "") + renderer.renderToken(tokens, index, options)
  );
};
const defaultFence = md.renderer.rules.fence.bind(md.renderer.rules);
md.renderer.rules.fence = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  const locale = env.locale;
  const hasAlternatives =
    token.info.trim() === "sh" && convertCommands(token.content, "pnpm") !== token.content;
  const tabs = hasAlternatives
    ? `<div class="package-managers" role="group" aria-label="${locale.managerLabel}">${packageManagers
        .map(
          (manager) =>
            `<button type="button" data-select-manager="${manager}" aria-pressed="${manager === "npm"}">${manager === "yarn" ? "Yarn" : manager === "bun" ? "Bun" : manager}</button>`,
        )
        .join("")}</div>`
    : `<span class="code-language">${escape(token.info.trim().split(/\s+/)[0])}</span>`;
  const code = hasAlternatives
    ? packageManagers
        .map(
          (manager) =>
            `<pre data-package-manager="${manager}"${manager === "npm" ? "" : " hidden"}><code class="language-sh">${escape(convertCommands(token.content, manager))}</code></pre>`,
        )
        .join("")
    : defaultFence(tokens, index, options, env, renderer);
  const copyIcon = `<svg class="copy-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>`;
  const checkIcon = `<svg class="check-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m5 12 4 4L19 6"/></svg>`;
  return `<div class="code-block"><div class="code-toolbar">${tabs}<button type="button" class="copy-code" aria-label="${locale.copy}" title="${locale.copy}" data-copy-state="idle" data-copy-code data-copy-label="${locale.copy}" data-copied-label="${locale.copied}" data-copy-failed="${locale.copyFailed}" disabled>${copyIcon}${checkIcon}</button></div>${code}<div class="copy-status" role="status" aria-live="polite" data-copy-status></div></div>\n`;
};
const css = await readFile(join(root, "scripts/docs.css"), "utf8");
await mkdir(output, { recursive: true });
const clientScript = await readFile(join(root, "scripts/docs-client.js"), "utf8");
const builds = [
  { versionPrefix: "", pageVersion: version, contentRoot: source },
  { versionPrefix: `v${version}/`, pageVersion: version, contentRoot: source },
];
for (const entry of await readdir(join(source, "versions"), { withFileTypes: true })) {
  if (!entry.isDirectory() || !/^\d+\.\d+\.\d+$/.test(entry.name) || entry.name === version)
    continue;
  builds.push({
    versionPrefix: `v${entry.name}/`,
    pageVersion: entry.name,
    contentRoot: join(source, "versions", entry.name),
    archived: true,
  });
}
for (const { versionPrefix, pageVersion, contentRoot, archived } of builds) {
  for (const locale of locales) {
    const available = new Set(await readdir(join(contentRoot, locale.prefix)));
    const pageEntries = [...pages.entries()].filter(
      ([, [slug]]) => !archived || available.has(`${slug}.md`),
    );
    const prefix = versionPrefix + locale.prefix;
    await mkdir(join(output, prefix), { recursive: true });
    await writeFile(join(output, prefix, "style.css"), css);
    await writeFile(join(output, prefix, "docs.js"), clientScript);
    await cp(join(root, "scripts/fonts"), join(output, prefix, "fonts"), { recursive: true });
    const pageBase = base + prefix;
    for (const [pageIndex, [slug]] of pageEntries) {
      const title = locale.titles[pageIndex];
      const text = await readFile(join(contentRoot, locale.prefix, `${slug}.md`), "utf8");
      const env = { locale };
      const tokens = md.parse(text, env);
      const headings = [];
      const usedIds = new Set(["main-content"]);
      for (const [index, token] of tokens.entries()) {
        if (token.type !== "heading_open" || !["h2", "h3"].includes(token.tag)) continue;
        const inline = tokens[index + 1];
        const text = inline.children
          .filter((child) => child.type !== "html_inline")
          .map((child) => child.content)
          .join("");
        const slug =
          text
            .toLowerCase()
            .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
            .replace(/^-|-$/g, "") || "section";
        let id = slug;
        let suffix = 2;
        while (usedIds.has(id)) id = `${slug}-${suffix++}`;
        usedIds.add(id);
        token.attrSet("id", id);
        tokens[index + 2].meta = { anchor: id, text };
        headings.push({ id, text, level: token.tag });
      }
      const content = md.renderer
        .render(tokens, md.options, env)
        .replaceAll(/href="([^"]+)\.md(#[^"]*)?"/g, 'href="$1.html$2"');
      const nav = sectionIds
        .map((section, sectionIndex) => {
          const links = pageEntries
            .filter(([, page]) => page[2] === section)
            .map(
              ([index, [id]]) =>
                `<a href="${pageBase}${id === "index" ? "" : `${id}.html`}"${id === slug ? ' aria-current="page"' : ""}>${escape(locale.titles[index])}</a>`,
            );
          return links.length
            ? `<section class="nav-section"><h2>${escape(locale.sections[sectionIndex])}</h2><div>${links.join("")}</div></section>`
            : "";
        })
        .join("");
      const languages = locales
        .map(
          (target) =>
            `<a lang="${target.lang}" hreflang="${target.lang}" href="${base}${versionPrefix}${target.prefix}${slug === "index" ? "" : `${slug}.html`}"${target.lang === locale.lang ? ' aria-current="true"' : ""}>${target.label}</a>`,
        )
        .join("");
      const toc = headings.length
        ? `<aside class="toc" aria-label="${locale.onThisPage}"><p class="toc-label">${locale.onThisPage}</p><nav>${headings.map((heading) => `<a href="#${encodeURIComponent(heading.id)}"${heading.level === "h3" ? ' class="toc-subheading"' : ""}>${escape(heading.text)}</a>`).join("")}</nav></aside>`
        : "";
      await writeFile(
        join(output, prefix, `${slug}.html`),
        `<!doctype html>
<html lang="${locale.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${escape(locale.description)}">
<title>${escape(title)} · cf-stack</title><link rel="stylesheet" href="${pageBase}style.css"><script src="${pageBase}docs.js" defer></script></head>
<body><a class="skip-link" href="#main-content">${locale.skip}</a><header class="site-header"><div class="brand-group"><a class="brand" href="${pageBase}">cf-stack</a><span class="version">${locale.versionLabel} · v${escape(pageVersion)}</span></div><div class="header-tools"><div class="languages" role="group" aria-label="Language / 語言">${languages}</div><a class="source-link" href="https://github.com/maxam2017/cf-stack">GitHub</a><a class="source-link" href="https://www.npmjs.com/package/cf-stack">npm</a></div></header>
<div class="layout"><aside class="sidebar"><p class="sidebar-label">${locale.navigation}</p><nav aria-label="${locale.navigation}">${nav}</nav></aside><details class="mobile-nav"><summary>${locale.navigation}</summary><nav aria-label="${locale.navigation}">${nav}</nav></details><main id="main-content" tabindex="-1"><p class="breadcrumb"><a href="${pageBase}">cf-stack</a><span>/</span>${escape(title)}</p><article>${content}<footer>${escape(locale.footer(pageVersion))}</footer></article></main>${toc}</div></body></html>`,
      );
    }
  }
}
console.log(
  `Built ${pages.length} pages in ${locales.length} languages, v${version} and ${builds.length - 2} archived version(s) → docs/dist`,
);
if (process.argv.includes("--serve")) {
  const port = Number(process.env.PORT ?? 4173);
  createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      if (path === "/") {
        res.writeHead(302, { location: base });
        res.end();
        return;
      }
      if (!path.startsWith(base)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      path = path.slice(base.length);
      if (!path || path.endsWith("/")) path += "index.html";
      const file = resolve(output, path);
      if (!file.startsWith(output + "/") || !(await stat(file)).isFile())
        throw new Error("not found");
      res.writeHead(200, {
        "content-type":
          extname(file) === ".woff2"
            ? "font/woff2"
            : ({
                ".css": "text/css",
                ".js": "text/javascript",
                ".txt": "text/plain",
                ".md": "text/plain",
              }[extname(file)] ?? "text/html") + "; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; style-src 'self'; script-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
      });
      res.end(await readFile(file));
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  }).listen(port, "127.0.0.1", () => console.log(`Docs: http://127.0.0.1:${port}${base}`));
}
