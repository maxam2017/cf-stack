import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, readdir, rm, access } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createProject, addResource, loadProject } from "../dist/project.mjs";
import { createManifest, validateManifest } from "../dist/manifest.mjs";
import { run } from "../dist/process.mjs";

async function fixture(t) {
  const parent = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-templates-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  return parent;
}

for (const template of ["worker", "web-app"]) {
  test(`${template} generates an independent project with shared deployment contracts`, async (t) => {
    const root = join(await fixture(t), "project");
    const result = await createProject({ name: "test-project", directory: root, template });
    assert.equal(result.template, template);
    const manifest = await loadProject(root);
    assert.equal(manifest.project.template, template);
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    assert.equal(pkg.private, true);
    assert.equal(pkg.scripts.dev, "node scripts/types.mjs && cf dev");
    assert.equal(pkg.scripts.deploy, "node scripts/deploy.mjs");
    assert.equal(pkg.dependencies?.hono !== undefined, template === "worker");
    assert.equal(pkg.dependencies?.react !== undefined, template === "web-app");
    assert.equal(pkg.dependencies?.["react-router"] !== undefined, template === "web-app");
    assert.equal(pkg.dependencies?.["cf-stack"], undefined);
    for (const script of ["env:seal", "env:unseal", "env:check", "env:show"])
      assert.equal(pkg.scripts[script], `node scripts/env.mjs ${script.split(":")[1]}`);
    assert.ok(pkg.devDependencies["age-encryption"]);
    for (const path of [
      "TEMPLATE.md",
      ".env.example",
      ".github/workflows/deploy.yml",
      ".github/workflows/setup-guard.yml",
      "scripts/manifest.mjs",
      "scripts/env.mjs",
      "scripts/deploy.mjs",
      "scripts/types.mjs",
      "terraform/main.tf",
    ]) {
      await access(join(root, path));
    }
    assert.match(await readFile(join(root, "scripts/deploy.mjs"), "utf8"), /--no-provision/);
    assert.match(await readFile(join(root, ".github/workflows/deploy.yml"), "utf8"), /queue: max/);
    assert.match(await readFile(join(root, ".github/workflows/deploy.yml"), "utf8"), /AGE_KEY/);
    assert.match(
      await readFile(join(root, "cloudflare.config.ts"), "utf8"),
      /bindings\.secret\(\)/,
    );
    const ignore = await readFile(join(root, ".gitignore"), "utf8");
    assert.match(ignore, /!\.env\.age/);
    assert.match(ignore, /!\.env\.recipients/);
    assert.doesNotMatch(await readFile(join(root, "README.md"), "utf8"), /__TEMPLATE_/);
    const config = await readFile(join(root, "vite.config.ts"), "utf8");
    if (template === "web-app") {
      assert.match(config, /@react-router\/dev\/vite/);
      assert.match(config, /@cloudflare\/vite-plugin/);
      assert.doesNotMatch(config, /@vitejs\/plugin-react/);
      for (const path of [
        "app/root.tsx",
        "app/context.ts",
        "app/routes.ts",
        "app/routes/home.tsx",
        "app/routes/health.ts",
        "app/routes/api.ts",
        "workers/app.ts",
        "react-router.config.ts",
      ])
        await access(join(root, path));
      assert.match(await readFile(join(root, "react-router.config.ts"), "utf8"), /ssr:\s*true/);
      const routerConfig = await readFile(join(root, "cloudflare.config.ts"), "utf8");
      assert.match(routerConfig, /\.\/workers\/app\.ts/);
      assert.match(routerConfig, /notFoundHandling: "none"/);
      assert.match(await readFile(join(root, "src/env.d.ts"), "utf8"), /ASSETS: Fetcher/);
      await assert.rejects(access(join(root, "src/index.ts")), { code: "ENOENT" });
    } else {
      assert.doesNotMatch(config, /plugin-react/);
      await access(join(root, "src/app.ts"));
      await access(join(root, "src/index.ts"));
      await access(join(root, "test/worker.test.mjs"));
      assert.doesNotMatch(await readFile(join(root, "src/env.d.ts"), "utf8"), /ASSETS: Fetcher/);
    }
    await addResource({ directory: root, type: "d1", binding: "DB" });
    assert.equal((await loadProject(root)).project.template, template);
    assert.match(await readFile(join(root, "src/env.d.ts"), "utf8"), /DB: D1Database/);
    const userFile = join(root, template === "web-app" ? "workers/app.ts" : "src/index.ts");
    await writeFile(userFile, "// user-owned server\n");
    await addResource({ directory: root, type: "kv", binding: "CACHE" });
    const doResult = await addResource({ directory: root, type: "do", binding: "COUNTERS" });
    assert.deepEqual(doResult.resource, { type: "do", className: "Counters" });
    assert.equal(await readFile(userFile, "utf8"), "// user-owned server\n");
    assert.match(
      await readFile(join(root, "src/env.d.ts"), "utf8"),
      /COUNTERS: DurableObjectNamespace/,
    );
    assert.match(
      await readFile(join(root, "cloudflare.config.ts"), "utf8"),
      /bindings\.durableObject/,
    );
  });
}

test("template previews are offline, default to worker and reject invalid choices before writes", async (t) => {
  const parent = await fixture(t);
  for (const template of ["worker", "web-app"]) {
    const result = await createProject({
      name: "test-project",
      directory: join(parent, template),
      template,
      dryRun: true,
    });
    assert.equal(result.template, template);
    assert.equal(result.remoteChanges, false);
  }
  assert.equal(
    (
      await createProject({
        name: "test-project",
        directory: join(parent, "default"),
        dryRun: true,
      })
    ).template,
    "worker",
  );
  await assert.rejects(
    createProject({ name: "test-project", directory: join(parent, "bad"), template: "../../bad" }),
    { code: "INVALID_INPUT" },
  );
  assert.deepEqual(await readdir(parent), []);
});

test("legacy manifests without a template remain valid and unchanged", () => {
  const manifest = createManifest("test-project");
  delete manifest.project.template;
  assert.equal(validateManifest(manifest), manifest);
  assert.equal(manifest.project.template, undefined);
  assert.throws(
    () => validateManifest({ ...manifest, project: { ...manifest.project, template: "unknown" } }),
    /template/,
  );
});

test("ASSETS is reserved for web templates but remains available in legacy worker projects", async (t) => {
  const parent = await fixture(t);
  for (const template of ["web-app"]) {
    const root = join(parent, template);
    await createProject({ name: "test-project", directory: root, template });
    await assert.rejects(
      addResource({ directory: root, type: "kv", binding: "ASSETS" }),
      /ASSETS.*reserved/,
    );
    assert.deepEqual((await loadProject(root)).resources, {});
  }
  const root = join(parent, "worker");
  await createProject({ name: "test-project", directory: root });
  await addResource({ directory: root, type: "kv", binding: "ASSETS" });
  assert.equal((await loadProject(root)).resources.ASSETS.type, "kv");
});

test("web templates reject ASSETS secrets before Terraform and without revealing their values", async (t) => {
  const parent = await fixture(t);
  for (const template of ["web-app"]) {
    const root = join(parent, template);
    await createProject({ name: "test-project", directory: root, template });
    const result = await run(process.execPath, ["scripts/deploy.mjs"], {
      cwd: root,
      allowFailure: true,
      env: {
        CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
        CLOUDFLARE_API_TOKEN: "fake-token",
        TF_STATE_BUCKET: "fake-state",
        AWS_ACCESS_KEY_ID: "fake-id",
        AWS_SECRET_ACCESS_KEY: "fake-secret",
        GITHUB_REF: "refs/heads/main",
        CF_STACK_WORKER_SECRETS: '{"ASSETS":"private-secret-sentinel"}',
      },
    });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /Invalid WORKER_SECRETS name/);
    assert.doesNotMatch(result.stdout + result.stderr, /private-secret-sentinel/);
    assert.equal((await readdir(root)).includes(".cf-stack"), false);
  }
});
