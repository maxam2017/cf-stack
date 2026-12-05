import { mkdtemp, rm, readFile, access } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-package-"));
function run(command, args, cwd = root) {
  const result = spawnSync(command, args, {
    cwd, encoding: "utf8", timeout: 180_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, NODE_TEST_CONTEXT: undefined, CI: "true", CF_SEND_TELEMETRY: "false" },
  });
  if (result.status !== 0) throw new Error(`Package check failed (${command}).\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
try {
  const [packed] = JSON.parse(run("npm", ["pack", "--json", "--pack-destination", temp]));
  const install = join(temp, "install");
  run("npm", ["install", "--prefix", install, join(temp, packed.filename), "--ignore-scripts", "--no-audit", "--no-fund"]);
  const bin = join(install, "node_modules/.bin/cf-stack");
  const project = join(temp, "project");
  const version = JSON.parse(run(bin, ["--version", "--json"]));
  assert.equal(version.data.version, packed.version);
  const created = JSON.parse(run(bin, ["create", "packed-worker", "--directory", project, "--non-interactive", "--json"]));
  assert.equal(created.ok, true);
  const added = JSON.parse(run(bin, ["add", "d1", "--binding", "DB", "--directory", project, "--non-interactive", "--json"]));
  assert.equal(added.ok, true);
  const preview = JSON.parse(run(bin, ["setup", "--directory", project, "--account", "a".repeat(32), "--repo", "tester/packed-worker", "--dry-run", "--json"]));
  assert.equal(preview.data.remoteChanges, false);
  for (const path of [".github/workflows/deploy.yml", ".github/workflows/setup-guard.yml", ".gitignore", ".dev.vars.example", "AGENTS.md", "scripts/manifest.mjs", "scripts/setup-guard.mjs", "resources.schema.json"]) {
    await access(join(project, path));
  }
  const config = await readFile(join(project, "cloudflare.config.ts"), "utf8");
  assert.match(config, /CF_STACK_DEPLOY/);
  assert.match(await readFile(join(project, ".github/workflows/deploy.yml"), "utf8"), /queue: max/);
  assert.doesNotMatch(await readFile(join(project, "README.md"), "utf8"), /__PROJECT_NAME__|__CF_STACK_DOCS__/);
  console.log(`PASS: installed npm tarball ${packed.name}@${packed.version}; executable, create/add/setup preview and all template dotfiles verified. Not published.`);
} finally {
  await rm(temp, { recursive: true, force: true });
}
