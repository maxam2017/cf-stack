import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { createProject } from "../src/project.mjs";

// Real local build / Terraform validation / emulated storage. No cloud credentials.
const workspace = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-smoke-"));
const root = join(workspace, "worker");
const env = { ...process.env, CF_SEND_TELEMETRY: "false", CI: "true" };
for (const key of Object.keys(env)) {
  if (/TOKEN|SECRET|PASSWORD|CREDENTIAL|CLOUDFLARE|GITHUB|^GH_|^AWS_|^NODE_TEST_CONTEXT$/.test(key)) delete env[key];
}
function run(command, args, extra = {}) {
  const result = spawnSync(command, args, { cwd: root, env: { ...env, ...extra }, encoding: "utf8", timeout: 300_000, maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`Local check failed: ${command} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
let dev;
try {
  const created = await createProject({ name: "smoke-worker", directory: root, resources: ["kv:CACHE", "d1:DB", "r2:FILES"], crons: ["*/5 * * * *"] });
  run("npm", ["install"]);
  run("npm", ["run", "check"]);
  run("terraform", ["-chdir=terraform", "fmt", "-check"]);
  run("terraform", ["-chdir=terraform", "init", "-backend=false", "-input=false"]);
  run("terraform", ["-chdir=terraform", "validate"]);
  const cf = join(root, "node_modules/.bin/cf");
  run(cf, ["deploy", "--prebuilt", "--mode", "production", "--no-provision", "--dry-run"]);

  await writeFile(join(root, "migrations/DB/0001_smoke.sql"), "CREATE TABLE smoke (value TEXT NOT NULL);\nINSERT INTO smoke VALUES ('migrated');\n");
  run("npm", ["run", "migrate:local"]);
  const index = join(root, "src/index.ts");
  await writeFile(index, (await readFile(index, "utf8")).replace(
    'if (pathname === "/health")',
    `if (pathname === "/__storage_probe") {
      const row = await env.DB.prepare("SELECT value FROM smoke").first();
      await env.CACHE.put("probe", "kv-ok");
      await env.FILES.put("probe", "r2-ok");
      return Response.json({ row, kv: await env.CACHE.get("probe"), r2: await (await env.FILES.get("probe"))?.text() });
    }
    if (pathname === "/health")`,
  ));
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  dev = spawn(cf, ["dev", "--port", String(port), "--host", "127.0.0.1"], {
    cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  dev.stdout.on("data", (chunk) => { log = (log + chunk).slice(-20_000); });
  dev.stderr.on("data", (chunk) => { log = (log + chunk).slice(-20_000); });
  let result;
  for (let attempt = 0; attempt < 45; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/__storage_probe`, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) { result = await response.json(); break; }
    } catch { /* Wait for the local test server only. */ }
    if (dev.exitCode !== null) break;
    await delay(500);
  }
  assert.deepEqual(result, { row: { value: "migrated" }, kv: "kv-ok", r2: "r2-ok" }, log);
  const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
  assert.equal(health.projectId, created.projectId);
  process.kill(-dev.pid, "SIGTERM");
  dev = undefined;

  await mkdir(join(root, ".cf-stack"), { recursive: true });
  const manifest = JSON.parse(await readFile(join(root, "resources.json"), "utf8"));
  const output = Object.fromEntries(Object.entries(manifest.resources).map(([binding, resource]) => [
    binding, { ...resource, id: resource.type === "d1" ? created.projectId : resource.type === "kv" ? created.projectId.replaceAll("-", "") : resource.name },
  ]));
  await writeFile(join(root, ".cf-stack/bindings.json"), JSON.stringify(output));
  run("npm", ["run", "build"], { CF_STACK_DEPLOY: "1", GITHUB_SHA: "fixture-revision" });
  run(cf, ["deploy", "--prebuilt", "--mode", "production", "--no-provision", "--dry-run"]);
  console.log("PASS: independent TypeScript build, Terraform validate, local D1 migrations + KV/R2, deployment bindings dry-run. No cloud API calls authorized.");
} finally {
  if (dev) {
    try { process.kill(-dev.pid, "SIGTERM"); } catch { /* Already stopped. */ }
  }
  await rm(workspace, { recursive: true, force: true });
}
