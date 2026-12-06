import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { createProject } from "../dist/project.mjs";
import { TEMPLATES, usesAssets } from "../dist/manifest.mjs";

// Real local build / Terraform validation / emulated storage. No cloud credentials.
const workspace = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-smoke-"));
let root;
const env = { ...process.env, CF_SEND_TELEMETRY: "false", CI: "true" };
for (const key of Object.keys(env)) {
  if (/TOKEN|SECRET|PASSWORD|CREDENTIAL|CLOUDFLARE|GITHUB|^GH_|^AWS_|^NODE_TEST_CONTEXT$/.test(key))
    delete env[key];
}
function run(command, args, extra = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...env, ...extra },
    encoding: "utf8",
    timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error(
      `Local check failed: ${command} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`,
    );
  return result.stdout;
}
let dev;
async function waitFor(check, message) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const result = await check();
      if (result) return result;
    } catch {
      /* Wait only for this local server or its reload. */
    }
    if (dev?.exitCode !== null) break;
    await delay(250);
  }
  throw new Error(message);
}
async function startServer(binary, args) {
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  dev = spawn(binary, [...args, "--port", String(port), "--host", "127.0.0.1"], {
    cwd: root,
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  dev.stdout.on("data", (chunk) => {
    log = (log + chunk).slice(-20_000);
  });
  dev.stderr.on("data", (chunk) => {
    log = (log + chunk).slice(-20_000);
  });
  const url = `http://127.0.0.1:${port}`;
  await waitFor(
    async () => (await fetch(`${url}/health`, { signal: AbortSignal.timeout(1_000) })).ok,
    `Local server failed to start for ${root}`,
  );
  return { url, log: () => log };
}
function stopServer() {
  if (dev) {
    try {
      process.kill(-dev.pid, "SIGTERM");
    } catch {
      /* Already stopped. */
    }
    dev = undefined;
  }
}
async function smokeTemplate(template) {
  root = join(workspace, template);
  const created = await createProject({
    name: `smoke-${template}`,
    directory: root,
    template,
    resources: ["kv:CACHE", "d1:DB", "r2:FILES", "do:COUNTERS"],
    crons: ["*/5 * * * *"],
  });
  const entrypoint = join(root, template === "web-app" ? "workers/app.ts" : "src/index.ts");
  await writeFile(
    entrypoint,
    `${await readFile(entrypoint, "utf8")}\nexport class Counters {\n  async fetch() { return new Response("ok"); }\n}\n`,
  );
  run("npm", ["install"]);
  run("npm", ["run", "check"]);
  run("terraform", ["-chdir=terraform", "fmt", "-check"]);
  run("terraform", ["-chdir=terraform", "init", "-backend=false", "-input=false"]);
  run("terraform", ["-chdir=terraform", "validate"]);
  const cf = join(root, "node_modules/.bin/cf");
  const deployArgs = ["deploy", "--prebuilt"];
  if (template !== "web-app") deployArgs.push("--mode", "production");
  deployArgs.push("--no-provision", "--dry-run");
  run(cf, deployArgs);

  await writeFile(
    join(root, "migrations/DB/0001_smoke.sql"),
    "CREATE TABLE smoke (value TEXT NOT NULL);\nINSERT INTO smoke VALUES ('migrated');\n",
  );
  run("npm", ["run", "migrate:local"]);
  const probe = `const row = await env.DB.prepare("SELECT value FROM smoke").first();
      await env.CACHE.put("probe", "kv-ok");
      await env.FILES.put("probe", "r2-ok");
      return Response.json({ row, kv: await env.CACHE.get("probe"), r2: await (await env.FILES.get("probe"))?.text() });`;
  if (template === "web-app") {
    await writeFile(
      join(root, "app/routes/probe.ts"),
      `import type { Route } from "./+types/probe";
import { cloudflareContext } from "../context.ts";

export async function loader({ context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  ${probe}
}
`,
    );
    const routesPath = join(root, "app/routes.ts");
    const routes = await readFile(routesPath, "utf8");
    await writeFile(
      routesPath,
      routes.replace(
        '  route("api/*"',
        '  route("api/__storage_probe", "routes/probe.ts"),\n  route("api/*"',
      ),
    );
  } else {
    const index = join(root, "src/app.ts");
    const original = await readFile(index, "utf8");
    await writeFile(
      index,
      original.replace(
        "app.onError(",
        `app.get("/api/__storage_probe", async (c) => { const env = c.env; ${probe} });\napp.onError(`,
      ),
    );
  }
  const server = await startServer(cf, ["dev"]);
  const result = await waitFor(async () => {
    const response = await fetch(`${server.url}/api/__storage_probe`, {
      signal: AbortSignal.timeout(1_000),
    });
    return response.ok && (await response.json());
  }, `Local storage probe failed: ${server.log()}`);
  assert.deepEqual(result, { row: { value: "migrated" }, kv: "kv-ok", r2: "r2-ok" });
  const health = await (await fetch(`${server.url}/health`)).json();
  assert.equal(health.projectId, created.projectId);
  if (template === "worker") {
    assert.deepEqual(await (await fetch(`${server.url}/api/hello`)).json(), {
      message: "Hello from Hono.",
    });
    const index = join(root, "src/app.ts");
    await writeFile(
      index,
      (await readFile(index, "utf8")).replace("Hello from Hono.", "Reloaded Hono."),
    );
    await waitFor(
      async () =>
        (await (await fetch(`${server.url}/api/hello`)).json()).message === "Reloaded Hono.",
      `Worker reload failed: ${server.log()}`,
    );
  }
  if (template === "web-app") {
    const home = await fetch(server.url + "/");
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type") ?? "", /text\/html/);
    const html = await home.text();
    assert.match(html, /Hello from the server/);
    assert.match(html, new RegExp(created.projectId));
    const healthResponse = await fetch(`${server.url}/health`);
    assert.equal(healthResponse.status, 200);
    assert.equal(healthResponse.headers.get("cache-control"), "no-store");
    assert.equal((await healthResponse.json()).projectId, created.projectId);
    for (const path of ["/api", "/api/missing"]) {
      const response = await fetch(server.url + path);
      assert.equal(response.status, 404);
      assert.match(response.headers.get("content-type") ?? "", /application\/json/);
      assert.deepEqual(await response.json(), { error: "Not found" });
    }
    assert.equal((await fetch(server.url + "/missing")).status, 404);
    const homePath = join(root, "app/routes/home.tsx");
    await writeFile(
      homePath,
      (await readFile(homePath, "utf8")).replace(
        "Hello from the server",
        "Reloaded from the server",
      ),
    );
    await waitFor(
      async () =>
        (await (await fetch(server.url + "/")).text()).includes("Reloaded from the server"),
      `React Router dev reload failed: ${server.log()}`,
    );
  }
  stopServer();

  await mkdir(join(root, ".cf-stack"), { recursive: true });
  const manifest = JSON.parse(await readFile(join(root, "resources.json"), "utf8"));
  const output = Object.fromEntries(
    Object.entries(manifest.resources)
      .filter(([, resource]) => resource.type !== "do")
      .map(([binding, resource]) => [
        binding,
        {
          ...resource,
          id:
            resource.type === "d1"
              ? created.projectId
              : resource.type === "kv"
                ? created.projectId.replaceAll("-", "")
                : resource.name,
        },
      ]),
  );
  await writeFile(join(root, ".cf-stack/bindings.json"), JSON.stringify(output));
  run("npm", ["run", "build"], { CF_STACK_DEPLOY: "1", GITHUB_SHA: "fixture-revision" });
  run(cf, deployArgs);
  if (usesAssets(template)) {
    const preview = await startServer(join(root, "node_modules/.bin/vite"), ["preview"]);
    const deployedHealth = await (await fetch(`${preview.url}/health`)).json();
    assert.equal(deployedHealth.projectId, created.projectId);
    assert.equal(deployedHealth.revision, "fixture-revision");
    const page = await fetch(`${preview.url}/`);
    assert.equal(page.status, 200);
    const body = await page.text();
    assert.match(body, /Reloaded from the server/);
    assert.match(body, /fixture-revision/);
    const missingPage = await fetch(`${preview.url}/missing`);
    assert.equal(missingPage.status, 404);
    const missing = await fetch(`${preview.url}/api/missing`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "Not found" });
    stopServer();
  }
  console.log(
    `PASS ${template}: independent build, Terraform validate, local D1/KV/R2, ${template === "worker" ? "Worker reload, " : "SSR/resource routing, dev reload, production preview, "}deployment bindings dry-run. No cloud API calls.`,
  );
}
try {
  for (const template of TEMPLATES) await smokeTemplate(template);
} finally {
  stopServer();
  await rm(workspace, { recursive: true, force: true });
}
