import MarkdownIt from "markdown-it";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { convertCommands, packageManagers } from "./docs-package-managers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = join(root, "docs");
const output = join(source, "dist");
const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const base = process.env.DOCS_BASE ?? "/cf-stack/";
if (!/^\/[a-zA-Z0-9/_-]*\/$/.test(base) && base !== "/") throw new Error("DOCS_BASE must be an absolute path ending with /");
const pages = [
  ["index", "Overview"], ["getting-started", "Quick start"], ["cli", "CLI reference"],
  ["agents", "For agents"], ["resources", "Resources & migrations"], ["setup", "Cloud setup"],
  ["production-guard", "Production coordination"],
  ["state", "Terraform state"], ["destructive-changes", "Destructive changes"],
  ["troubleshooting", "Troubleshooting"], ["security", "Security & costs"], ["release", "Release checklist"],
];
const locales = [
  {
    lang: "en", prefix: "", label: "English",
    titles: pages.map(([, title]) => title),
    description: "Documentation for cf-stack, a CLI for creating TypeScript Cloudflare Workers projects with Terraform and GitHub Actions.",
    navigation: "Documentation", versionLabel: "Documentation", managerLabel: "Package manager",
    footer: (version) => `Documentation for cf-stack ${version}.`,
  },
  {
    lang: "zh-TW", prefix: "zh-TW/", label: "繁體中文",
    titles: ["概覽", "快速開始", "CLI 參考", "代理程式操作", "資源與資料庫遷移", "雲端設定",
      "正式環境協調", "Terraform 狀態", "破壞性變更", "疑難排解", "安全與費用", "發佈檢查清單"],
    description: "cf-stack 使用文件：透過 CLI 建立 TypeScript Cloudflare Workers 專案，使用 Terraform 管理資源並以 GitHub Actions 部署。",
    navigation: "文件導覽", versionLabel: "使用文件", managerLabel: "套件管理工具",
    footer: (version) => `cf-stack ${version} 使用文件。`,
  },
];
const md = new MarkdownIt({ html: false, linkify: true });
const escape = (text) => md.utils.escapeHtml(text);
const defaultFence = md.renderer.rules.fence.bind(md.renderer.rules);
md.renderer.rules.fence = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  if (token.info.trim() !== "sh" ||
      convertCommands(token.content, "pnpm") === token.content) {
    return defaultFence(tokens, index, options, env, renderer);
  }
  return `<div class="command-examples">${packageManagers.map((manager) =>
    `<pre data-package-manager="${manager}"${manager === "npm" ? "" : " hidden"}><code class="language-sh">${escape(convertCommands(token.content, manager))}</code></pre>`
  ).join("")}</div>\n`;
};
const css = `
:root{color-scheme:light dark;--bg:#fbfaf7;--panel:#fff;--ink:#202b29;--muted:#60706b;--line:#dce3dc;--accent:#126448;--code:#eef2ec}
@media(prefers-color-scheme:dark){:root{--bg:#121a17;--panel:#19231e;--ink:#e5eee7;--muted:#a1b5a9;--line:#34443a;--accent:#8cdbad;--code:#223128}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 system-ui,-apple-system,sans-serif}
a{color:var(--accent);text-underline-offset:3px}header{padding:20px 32px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:20px}
.brand{font:700 23px ui-monospace,monospace;text-decoration:none;color:var(--ink)}.brand span{color:var(--accent)}.version{font-size:13px;color:var(--muted)}.header-tools{display:flex;align-items:center;flex-wrap:wrap;gap:16px}.languages{display:flex;gap:12px;font-size:13px}.languages [aria-current]{font-weight:650}
.package-managers{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 24px;font-size:13px;color:var(--muted)}.package-managers button{font:inherit;color:var(--ink);background:var(--panel);border:1px solid var(--line);border-radius:4px;padding:4px 10px;cursor:pointer}.package-managers button[aria-pressed=true]{border-color:var(--accent);color:var(--accent);font-weight:650}.package-managers button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.layout{display:grid;grid-template-columns:240px minmax(0,800px);gap:48px;max-width:1180px;margin:auto;padding:40px 28px}
nav{display:flex;flex-direction:column;gap:5px}nav a{padding:7px 12px;text-decoration:none;color:var(--muted);border-radius:6px;font-size:14px}nav a[aria-current]{background:var(--code);color:var(--accent);font-weight:650}
article{min-width:0}h1{font-size:38px;line-height:1.2;letter-spacing:-1.3px;margin:0 0 26px}h2{font-size:24px;margin-top:40px;letter-spacing:-.5px}h3{font-size:18px;margin-top:28px}
pre{overflow:auto;background:var(--code);padding:20px;border:1px solid var(--line);border-radius:10px;font-size:13px;line-height:1.65}
code{font-family:ui-monospace,SFMono-Regular,monospace}p code,li code,td code{background:var(--code);padding:2px 5px;border-radius:4px;font-size:.88em}
blockquote{margin:24px 0;padding:4px 20px;border-left:3px solid var(--accent);background:var(--code);color:var(--muted)}
table{width:100%;border-collapse:collapse;font-size:14px;display:block;overflow:auto}th,td{text-align:left;border-bottom:1px solid var(--line);padding:10px 14px}
footer{margin-top:48px;padding-top:20px;border-top:1px solid var(--line);font-size:13px;color:var(--muted)}ul,ol{padding-left:24px}li{margin:5px 0}
@media(max-width:760px){header{padding:16px 20px}.layout{grid-template-columns:1fr;gap:28px;padding:24px 20px}nav{flex-direction:row;flex-wrap:wrap;gap:2px}nav a{padding:5px 9px;font-size:12px}h1{font-size:30px}}
`;
await mkdir(output, { recursive: true });
const clientScript = await readFile(join(root, "scripts/docs-client.js"), "utf8");
for (const versionPrefix of ["", `v${version}/`]) {
  for (const locale of locales) {
    const prefix = versionPrefix + locale.prefix;
    await mkdir(join(output, prefix), { recursive: true });
    await writeFile(join(output, prefix, "style.css"), css);
    await writeFile(join(output, prefix, "docs.js"), clientScript);
    const pageBase = base + prefix;
    for (const [pageIndex, [slug]] of pages.entries()) {
      const title = locale.titles[pageIndex];
      const text = await readFile(join(source, locale.prefix, `${slug}.md`), "utf8");
      const content = md.render(text).replaceAll(/href="([^"]+)\.md(#[^"]*)?"/g, 'href="$1.html$2"');
      const nav = pages.map(([id], index) => `<a href="${pageBase}${id === "index" ? "" : `${id}.html`}"${id === slug ? ' aria-current="page"' : ""}>${escape(locale.titles[index])}</a>`).join("");
      const languages = locales.map((target) => `<a lang="${target.lang}" hreflang="${target.lang}" href="${base}${versionPrefix}${target.prefix}${slug === "index" ? "" : `${slug}.html`}"${target.lang === locale.lang ? ' aria-current="true"' : ""}>${target.label}</a>`).join("");
      const managerSelector = `<div class="package-managers" role="group" aria-label="${locale.managerLabel}"><span>${locale.managerLabel}</span>${packageManagers.map((manager) => `<button type="button" data-select-manager="${manager}" aria-pressed="${manager === "npm"}">${manager === "yarn" ? "Yarn" : manager === "bun" ? "Bun" : manager}</button>`).join("")}</div>`;
      await writeFile(join(output, prefix, `${slug}.html`), `<!doctype html>
<html lang="${locale.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${escape(locale.description)}">
<title>${escape(title)} · cf-stack</title><link rel="stylesheet" href="${pageBase}style.css"><script src="${pageBase}docs.js" defer></script></head>
<body><header><a class="brand" href="${pageBase}">cf<span>-stack</span></a><div class="header-tools"><span class="version">${locale.versionLabel} · v${escape(version)}</span><div class="languages" role="group" aria-label="Language / 語言">${languages}</div></div></header>
<div class="layout"><nav aria-label="${locale.navigation}">${nav}</nav><main>${managerSelector}<article>${content}<footer>${escape(locale.footer(version))}</footer></article></main></div></body></html>`);
    }
  }
}
console.log(`Built ${pages.length} pages in ${locales.length} languages plus v${version} snapshots → docs/dist`);
if (process.argv.includes("--serve")) {
  const port = Number(process.env.PORT ?? 4173);
  createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      if (path === "/") { res.writeHead(302, { location: base }); res.end(); return; }
      if (!path.startsWith(base)) { res.writeHead(404); res.end("Not found"); return; }
      path = path.slice(base.length);
      if (!path || path.endsWith("/")) path += "index.html";
      const file = resolve(output, path);
      if (!file.startsWith(output + "/") || !(await stat(file)).isFile()) throw new Error("not found");
      res.writeHead(200, {
        "content-type": ({ ".css": "text/css", ".js": "text/javascript" }[extname(file)] ?? "text/html") + "; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
      });
      res.end(await readFile(file));
    } catch { res.writeHead(404); res.end("Not found"); }
  }).listen(port, "127.0.0.1", () => console.log(`Docs: http://127.0.0.1:${port}${base}`));
}
