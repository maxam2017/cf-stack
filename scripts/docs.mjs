import MarkdownIt from "markdown-it";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, join, extname } from "node:path";
import { fileURLToPath } from "node:url";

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
const md = new MarkdownIt({ html: false, linkify: true });
const escape = (text) => md.utils.escapeHtml(text);
const css = `
:root{color-scheme:light dark;--bg:#fbfaf7;--panel:#fff;--ink:#202b29;--muted:#60706b;--line:#dce3dc;--accent:#126448;--code:#eef2ec}
@media(prefers-color-scheme:dark){:root{--bg:#121a17;--panel:#19231e;--ink:#e5eee7;--muted:#a1b5a9;--line:#34443a;--accent:#8cdbad;--code:#223128}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 system-ui,-apple-system,sans-serif}
a{color:var(--accent);text-underline-offset:3px}header{padding:20px 32px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:20px}
.brand{font:700 23px ui-monospace,monospace;text-decoration:none;color:var(--ink)}.brand span{color:var(--accent)}.version{font-size:13px;color:var(--muted);border:1px solid var(--line);padding:4px 12px;border-radius:20px}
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
for (const prefix of ["", `v${version}/`]) {
  await mkdir(join(output, prefix), { recursive: true });
  await writeFile(join(output, prefix, "style.css"), css);
  const pageBase = base + prefix;
  for (const [slug, title] of pages) {
    const text = await readFile(join(source, `${slug}.md`), "utf8");
    const content = md.render(text).replaceAll(/href="([^"]+)\.md(#[^"]*)?"/g, 'href="$1.html$2"');
    const nav = pages.map(([id, label]) => `<a href="${pageBase}${id === "index" ? "" : `${id}.html`}"${id === slug ? ' aria-current="page"' : ""}>${escape(label)}</a>`).join("");
    await writeFile(join(output, prefix, `${slug}.html`), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="cf-stack: independent Cloudflare Workers projects with Terraform, GitHub Actions, and an agent-friendly CLI.">
<title>${escape(title)} · cf-stack</title><link rel="stylesheet" href="${pageBase}style.css"></head>
<body><header><a class="brand" href="${pageBase}">cf<span>-stack</span></a><span class="version">v${escape(version)} · unofficial Cloudflare toolkit</span></header>
<div class="layout"><nav aria-label="Documentation">${nav}</nav><main><article>${content}<footer>Native Workers. Explicit infrastructure. No generator lock-in.<br>Documentation for cf-stack ${escape(version)}.</footer></article></main></div></body></html>`);
  }
}
console.log(`Built ${pages.length} pages plus v${version} snapshot → docs/dist`);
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
        "content-type": extname(file) === ".css" ? "text/css; charset=utf-8" : "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
      });
      res.end(await readFile(file));
    } catch { res.writeHead(404); res.end("Not found"); }
  }).listen(port, "127.0.0.1", () => console.log(`Docs: http://127.0.0.1:${port}${base}`));
}
