import { mkdtemp, rm, readFile, writeFile, access, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-package-"));
const env = { ...process.env, CI: "true", CF_SEND_TELEMETRY: "false" };
for (const key of Object.keys(env)) {
  if (/TOKEN|SECRET|PASSWORD|CREDENTIAL|CLOUDFLARE|GITHUB|^GH_|^AWS_|^NODE_TEST_CONTEXT$/.test(key))
    delete env[key];
}
function run(command, args, cwd = root) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
    env,
  });
  if (result.status !== 0)
    throw new Error(`Package check failed (${command}).\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
async function verifyTemplate(bin, template) {
  const project = join(temp, template);
  const created = JSON.parse(
    run(bin, [
      "create",
      `packed-${template}`,
      "--template",
      template,
      "--directory",
      project,
      "--non-interactive",
      "--json",
    ]),
  );
  assert.equal(created.ok, true);
  assert.equal(created.data.template, template);
  const added = JSON.parse(
    run(bin, [
      "add",
      "d1",
      "--binding",
      "DB",
      "--directory",
      project,
      "--non-interactive",
      "--json",
    ]),
  );
  assert.equal(added.ok, true);
  const addedDo = JSON.parse(
    run(bin, [
      "add",
      "do",
      "--binding",
      "RATE_LIMITER",
      "--class-name",
      "RateLimiter",
      "--directory",
      project,
      "--non-interactive",
      "--json",
    ]),
  );
  assert.equal(addedDo.ok, true);
  assert.deepEqual(addedDo.data.resource, { type: "do", className: "RateLimiter" });
  const entrypoint = join(project, template === "web-app" ? "workers/app.ts" : "src/index.ts");
  await writeFile(
    entrypoint,
    `${await readFile(entrypoint, "utf8")}\nexport class RateLimiter {\n  async fetch() { return new Response("ok"); }\n}\n`,
  );
  const preview = JSON.parse(
    run(bin, [
      "setup",
      "--directory",
      project,
      "--account",
      "a".repeat(32),
      "--repo",
      "tester/packed-worker",
      "--dry-run",
      "--json",
    ]),
  );
  assert.equal(preview.data.remoteChanges, false);
  for (const path of [
    ".github/workflows/deploy.yml",
    ".github/workflows/staging.yml",
    ".github/workflows/preview.yml",
    ".github/workflows/preview-build.yml",
    ".github/workflows/setup-guard.yml",
    ".gitignore",
    ".env.example",
    "AGENTS.md",
    "scripts/manifest.mjs",
    "scripts/env.mjs",
    "scripts/setup-guard.mjs",
    "scripts/preview.mjs",
    "resources.schema.json",
  ]) {
    await access(join(project, path));
  }
  const pkg = JSON.parse(await readFile(join(project, "package.json"), "utf8"));
  for (const script of ["env:seal", "env:unseal", "env:check", "env:show"])
    assert.ok(pkg.scripts[script], `missing ${script}`);
  assert.ok(pkg.devDependencies["age-encryption"]);
  assert.equal(pkg.scripts["deploy:staging"], "node scripts/deploy.mjs --staging");
  assert.match(await readFile(join(project, ".github/workflows/deploy.yml"), "utf8"), /AGE_KEY/);
  const config = await readFile(join(project, "cloudflare.config.ts"), "utf8");
  assert.match(config, /CF_STACK_DEPLOY/);
  assert.match(config, /bindings\.secret\(\)/);
  assert.match(config, /bindings\.durableObject/);
  assert.match(await readFile(join(project, ".github/workflows/deploy.yml"), "utf8"), /queue: max/);
  assert.doesNotMatch(
    await readFile(join(project, "README.md"), "utf8"),
    /__PROJECT_NAME__|__CF_STACK_DOCS__/,
  );
  await access(join(project, "TEMPLATE.md"));
  if (template === "worker") {
    await access(join(project, "src/app.ts"));
    assert.ok(pkg.dependencies?.hono, "worker template must depend on Hono");
  }
  if (template === "web-app") {
    for (const path of [
      "app/routes.ts",
      "app/routes/health.ts",
      "app/root.tsx",
      "workers/app.ts",
      "react-router.config.ts",
    ])
      await access(join(project, path));
    assert.ok(pkg.dependencies["react-router"], "web-app template must depend on React Router");
    assert.ok(pkg.devDependencies["@react-router/dev"]);
    assert.equal(pkg.dependencies.hono, undefined);
    await assert.rejects(access(join(project, "src/index.ts")), { code: "ENOENT" });
  }
  run("npm", ["install", "--no-audit", "--no-fund"], project);
  run("npm", ["run", "check"], project);
  console.log(
    `PASS packed ${template}: create/add/setup preview, independent tests/typecheck/build, template dotfiles.`,
  );
}
try {
  const packageSpec = process.env.CF_STACK_PACKAGE_SPEC;
  const packedOutput = packageSpec
    ? null
    : JSON.parse(run("npm", ["pack", "--json", "--pack-destination", temp]));
  // npm <=10 returns an array; npm >=11 returns an object keyed by package name.
  const packed = packageSpec
    ? null
    : Array.isArray(packedOutput)
      ? packedOutput[0]
      : Object.values(packedOutput)[0];
  const install = join(temp, "install");
  run("npm", [
    "install",
    "--prefix",
    install,
    packageSpec ?? join(temp, packed.filename),
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
  ]);
  const bin = join(install, "node_modules/.bin/cf-stack");
  const installed = JSON.parse(
    await readFile(join(install, "node_modules/cf-stack/package.json"), "utf8"),
  );
  const version = JSON.parse(run(bin, ["--version", "--json"]));
  assert.equal(version.data.version, installed.version);
  if (!packageSpec) {
    const packageRoot = join(install, "node_modules/cf-stack");
    const sources = (await readdir(join(root, "src"))).filter((name) => name.endsWith(".mts"));
    for (const source of sources) {
      await access(join(packageRoot, "dist", source.replace(/\.mts$/, ".mjs")));
    }
    await assert.rejects(access(join(install, "node_modules/typescript")), { code: "ENOENT" });
    for (const sourceDirectory of ["src", "typed"]) {
      await assert.rejects(access(join(packageRoot, sourceDirectory)), { code: "ENOENT" });
    }
    console.log(
      `PASS packed TypeScript CLI: ${sources.length} compiled modules; no runtime TypeScript compiler; install scripts disabled.`,
    );
  }
  for (const template of ["worker", "web-app"]) await verifyTemplate(bin, template);
  console.log(
    `PASS: ${packageSpec ? "registry package" : "local npm tarball"} ${installed.name}@${installed.version}; both templates verified. No publication performed by this test.`,
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
