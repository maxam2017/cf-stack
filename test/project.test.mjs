import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, readdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createProject, addResource, loadProject } from "../dist/project.mjs";
import {
  createManifest,
  validateManifest,
  withResource,
  bindingIssue,
  suggestBinding,
} from "../dist/manifest.mjs";
import { run } from "../dist/process.mjs";
import { destructiveChanges, authorizePlan } from "../templates/base/scripts/safety.mjs";
import { atomicJson, withLock } from "../dist/files.mjs";
import { hostname } from "node:os";
import { DOCS } from "../dist/errors.mjs";

const tempRoot = process.env.TMPDIR ?? tmpdir();
async function fixture(t) {
  const dir = await mkdtemp(join(tempRoot, "cf-stack-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
test("manifest validates names, uniqueness, reserved bindings and stable identity", () => {
  const manifest = createManifest("my-worker");
  assert.equal(manifest.project.visibility, "private");
  const updated = withResource(manifest, "kv", "CACHE");
  assert.equal(updated.project.id, manifest.project.id);
  assert.throws(() => withResource(updated, "d1", "CACHE"), /already exists/);
  assert.throws(() => withResource(manifest, "kv", "CF_STACK_PRIVATE"), /reserved/);
  assert.throws(() => createManifest("../../bad"), /slug/);
  assert.throws(() => validateManifest({ ...manifest, crons: ["bad"] }), /cron/);
  assert.throws(
    () => withResource(updated, "kv", "OTHER", updated.resources.CACHE.name),
    /duplicate/,
  );
});
test("Durable Object resources use class identity rather than a physical resource name", () => {
  const manifest = createManifest("my-worker");
  const updated = withResource(manifest, "do", "RATE_LIMITER");
  assert.deepEqual(updated.resources.RATE_LIMITER, {
    type: "do",
    className: "RateLimiter",
  });
  assert.equal(updated.project.id, manifest.project.id);
  assert.equal(
    withResource(manifest, "do", "COUNTERS", undefined, "AtomicCounter").resources.COUNTERS
      .className,
    "AtomicCounter",
  );
  assert.throws(
    () => withResource(manifest, "do", "COUNTERS", undefined, "not-a-class"),
    /PascalCase/,
  );
  assert.throws(
    () =>
      validateManifest({
        ...manifest,
        resources: {
          FIRST: { type: "do", className: "Counter" },
          SECOND: { type: "do", className: "Counter" },
        },
      }),
    /duplicate resource identity/,
  );
  assert.throws(
    () =>
      validateManifest({
        ...manifest,
        resources: { COUNTER: { type: "do", name: "not-supported" } },
      }),
    /class name/,
  );
});
test("binding validation and defaults use one namespace across resource types", () => {
  const resources = {
    DB: { type: "kv", name: "existing-cache" },
    DB_2: { type: "r2", name: "existing-files" },
  };
  assert.equal(suggestBinding("d1", resources), "DB_3");
  assert.match(bindingIssue("DB", { type: "d1", resources }), /KV.*DB_3/);
  assert.equal(bindingIssue("CACHE", { type: "kv", resources }), undefined);
  assert.match(bindingIssue("cache", { type: "kv" }), /uppercase/);
  assert.match(bindingIssue("CF_STACK_TEST", { type: "kv" }), /reserved/);
  assert.equal(bindingIssue("DB", { type: "kv", resources, allowExisting: true }), undefined);
  assert.match(
    bindingIssue("DB", { type: "kv", resources, allowExisting: true, name: "different-name" }),
    /already exists/,
  );
});
test("new resource names use project, resource type and a stable six-character suffix", () => {
  const manifest = createManifest("my-worker");
  for (const [type, binding] of [
    ["kv", "CACHE"],
    ["d1", "DB"],
    ["r2", "FILES"],
  ]) {
    const added = withResource(manifest, type, binding);
    assert.match(added.resources[binding].name, new RegExp(`^my-worker-${type}-[a-f0-9]{6}$`));
    assert.equal(
      withResource(manifest, type, binding).resources[binding].name,
      added.resources[binding].name,
    );
  }
  const longBinding = "A".repeat(63);
  assert.match(
    withResource(manifest, "r2", longBinding).resources[longBinding].name,
    /^my-worker-r2-[a-f0-9]{6}$/,
  );
});
test("resource name previews match apply, retries retain names, and legacy names stay untouched", async (t) => {
  const root = join(await fixture(t), "project");
  await createProject({ name: "my-worker", directory: root });
  await addResource({
    directory: root,
    type: "kv",
    binding: "OLD_CACHE",
    name: "my-worker-cache-12345678",
  });
  const preview = await addResource({ directory: root, type: "d1", binding: "DB", dryRun: true });
  const actual = await addResource({ directory: root, type: "d1", binding: "DB" });
  assert.match(actual.resource.name, /^my-worker-d1-[a-f0-9]{6}$/);
  assert.equal(actual.resource.name, preview.resource.name);
  assert.equal(
    (await addResource({ directory: root, type: "d1", binding: "DB" })).resource.name,
    actual.resource.name,
  );
  const manifest = await loadProject(root);
  assert.equal(manifest.resources.OLD_CACHE.name, "my-worker-cache-12345678");
});
test("create dry-run is offline and writes nothing", async (t) => {
  const parent = await fixture(t);
  const result = await createProject({
    name: "my-worker",
    directory: join(parent, "new"),
    resources: ["d1:DB"],
    dryRun: true,
  });
  assert.equal(result.remoteChanges, false);
  assert.deepEqual(await readdir(parent), []);
});
test("create emits an independent project and never overwrites existing targets", async (t) => {
  const parent = await fixture(t);
  const root = join(parent, "new");
  await createProject({
    name: "my-worker",
    directory: root,
    resources: ["d1:DB", "kv:CACHE", "r2:FILES", "do:COUNTERS:Counter"],
    crons: ["*/5 * * * *"],
  });
  const manifest = await loadProject(root);
  assert.deepEqual(Object.keys(manifest.resources), ["DB", "CACHE", "FILES", "COUNTERS"]);
  assert.match(await readFile(join(root, "src/env.d.ts"), "utf8"), /DB: D1Database/);
  assert.match(
    await readFile(join(root, "src/env.d.ts"), "utf8"),
    /COUNTERS: DurableObjectNamespace/,
  );
  assert.equal(manifest.resources.COUNTERS.className, "Counter");
  assert.match(await readFile(join(root, ".gitignore"), "utf8"), /\.cf-stack/);
  assert.match(await readFile(join(root, "scripts/manifest.mjs"), "utf8"), /validateManifest/);
  assert.ok((await readFile(join(root, "README.md"), "utf8")).includes(DOCS));
  assert.doesNotMatch(
    await readFile(join(root, "scripts/deploy.mjs"), "utf8"),
    /__CF_STACK_DOCS__/,
  );
  assert.match(await readFile(join(root, "package.json"), "utf8"), /my-worker/);
  assert.doesNotMatch(await readFile(join(root, "package.json"), "utf8"), /"cf-stack":/);
  assert.deepEqual(await readdir(join(root, "migrations/DB")), [".gitkeep"]);
  await assert.rejects(createProject({ name: "other-worker", directory: root }), {
    code: "PATH_EXISTS",
  });
  assert.equal((await loadProject(root)).project.id, manifest.project.id);
  // Generated tests import application dependencies, not the generator.
  const generatedTest = await readFile(join(root, "test/worker.test.mjs"), "utf8");
  assert.match(generatedTest, /from "\.\.\/src\/index\.ts"/);
  assert.doesNotMatch(generatedTest, /cf-stack/);
});
test("add is local, idempotent, preserves user files, and creates D1 migration directory", async (t) => {
  const root = join(await fixture(t), "project");
  await createProject({ name: "my-worker", directory: root });
  const custom = join(root, "terraform/custom.tf");
  await writeFile(custom, "# user-owned Terraform\n");
  await addResource({ directory: root, type: "d1", binding: "DB", dryRun: true });
  assert.deepEqual((await loadProject(root)).resources, {});
  assert.equal(
    (await addResource({ directory: root, type: "d1", binding: "DB" })).unchanged,
    false,
  );
  assert.equal((await addResource({ directory: root, type: "d1", binding: "DB" })).unchanged, true);
  assert.equal(await readFile(custom, "utf8"), "# user-owned Terraform\n");
  await assert.rejects(
    addResource({ directory: root, type: "kv", binding: "DB" }),
    /different settings/,
  );
  assert.equal((await loadProject(root)).resources.DB.type, "d1");
});
test("add do declares an idempotent SQLite binding without editing application source", async (t) => {
  const root = join(await fixture(t), "project");
  await createProject({ name: "my-worker", directory: root });
  const entrypoint = join(root, "src/index.ts");
  const original = await readFile(entrypoint, "utf8");
  const added = await addResource({
    directory: root,
    type: "do",
    binding: "RATE_LIMITER",
    className: "RateLimiter",
  });
  assert.deepEqual(added.resource, { type: "do", className: "RateLimiter" });
  assert.equal((await loadProject(root)).resources.RATE_LIMITER.className, "RateLimiter");
  assert.equal(
    (
      await addResource({
        directory: root,
        type: "do",
        binding: "RATE_LIMITER",
        className: "RateLimiter",
      })
    ).unchanged,
    true,
  );
  await assert.rejects(
    addResource({ directory: root, type: "do", binding: "RATE_LIMITER", className: "OtherClass" }),
    /different settings/,
  );
  await assert.rejects(
    addResource({ directory: root, type: "do", binding: "BAD", name: "not-a-do-class" }),
    /--class-name/,
  );
  assert.equal(await readFile(entrypoint, "utf8"), original);
  assert.match(
    await readFile(join(root, "src/env.d.ts"), "utf8"),
    /RATE_LIMITER: DurableObjectNamespace/,
  );
  const config = await readFile(join(root, "cloudflare.config.ts"), "utf8");
  assert.match(config, /bindings\.durableObject/);
  assert.match(config, /cfExports\.durableObject\(\{ storage: "sqlite" \}\)/);
});
test("add outside a project does not create metadata; symlinked manifests are refused", async (t) => {
  const root = await fixture(t);
  await assert.rejects(
    addResource({ directory: root, type: "kv", binding: "CACHE" }),
    /No resources.json/,
  );
  assert.deepEqual(await readdir(root), []);
  const target = join(root, "target.json");
  await writeFile(target, JSON.stringify(createManifest("my-worker")));
  await symlink(target, join(root, "resources.json"));
  await assert.rejects(loadProject(root), { code: "UNSAFE_PATH" });
});
test("add refuses to overwrite user-owned env type file", async (t) => {
  const root = join(await fixture(t), "project");
  await createProject({ name: "my-worker", directory: root });
  await writeFile(join(root, "src/env.d.ts"), "// user code\n");
  await assert.rejects(addResource({ directory: root, type: "kv", binding: "CACHE" }), /not owned/);
  assert.deepEqual((await loadProject(root)).resources, {});
});
test("malformed Worker secret JSON is not echoed in deployment diagnostics", async (t) => {
  const root = join(await fixture(t), "project");
  await createProject({ name: "my-worker", directory: root });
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
      CF_STACK_WORKER_SECRETS: '{"API_KEY": private-secret-sentinel',
    },
  });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /contents are intentionally withheld/);
  assert.doesNotMatch(result.stderr + result.stdout, /private-secret-sentinel/);
});
test("Terraform plan guard blocks deletion and both replacement orders", () => {
  for (const actions of [["delete"], ["delete", "create"], ["create", "delete"]]) {
    const plan = {
      format_version: "1.2",
      resource_changes: [{ address: 'cloudflare_d1_database.app["DB"]', change: { actions } }],
    };
    assert.equal(destructiveChanges(plan).length, 1);
    assert.throws(() => authorizePlan(plan, createManifest("my-worker"), {}), /DESTRUCTIVE_CHANGE/);
    assert.throws(
      () =>
        authorizePlan(plan, createManifest("my-worker"), {
          GITHUB_EVENT_NAME: "push",
          GITHUB_REF: "refs/heads/main",
          CF_STACK_ALLOW_DESTRUCTIVE: "true",
          CF_STACK_CONFIRM_PROJECT: "my-worker",
        }),
      /DESTRUCTIVE_CHANGE/,
    );
    assert.equal(
      authorizePlan(plan, createManifest("my-worker"), {
        GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_REF: "refs/heads/main",
        CF_STACK_ALLOW_DESTRUCTIVE: "true",
        CF_STACK_CONFIRM_PROJECT: "my-worker",
      }).length,
      1,
    );
  }
  assert.equal(
    authorizePlan({ format_version: "1.2", resource_changes: [] }, createManifest("my-worker"), {})
      .length,
    0,
  );
  assert.throws(() => destructiveChanges({}), /Invalid/);
  assert.throws(
    () =>
      destructiveChanges({
        format_version: "1.2",
        resource_changes: [{ address: "bad", change: {} }],
      }),
    /Invalid/,
  );
});
test("active local project lock prevents concurrent mutation", async (t) => {
  const root = await fixture(t);
  await withLock(root, "project", async () => {
    await assert.rejects(
      withLock(root, "project", () => assert.fail("must not run")),
      { code: "OPERATION_LOCKED" },
    );
  });
  assert.equal((await readdir(join(root, ".cf-stack"))).length, 0);
});
test("dead same-host lock is recoverable", async (t) => {
  const root = await fixture(t);
  await atomicJson(join(root, ".cf-stack/project.lock"), { host: hostname(), pid: 2147483647 });
  assert.equal(await withLock(root, "project", async () => "resumed"), "resumed");
});
