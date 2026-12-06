import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm, stat, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createProject, addSecret, addResource, loadProject } from "../dist/project.mjs";
import { createManifest, withSecret } from "../dist/manifest.mjs";
import { initEnv, ciKey, keygen } from "../dist/env-commands.mjs";
import {
  checkEnv,
  generateIdentityFile,
  generateTransientIdentity,
  parseEnv,
  readMeta,
  scanBuilt,
  sealEnv,
  summarizeCheck,
  unsealEnv,
} from "../dist/envfile.mjs";
import { setupPlan } from "../dist/setup.mjs";
import { run } from "../dist/process.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const cli = join(repoRoot, "bin/cf-stack.js");
const sentinel = "s3cret-sentinel-value";

async function fixture(t, options = {}) {
  const parent = await mkdtemp(join(tmpdir(), "cf-stack-env-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "app");
  await createProject({ name: "env-app", directory: root, template: "worker", ...options });
  return { parent, root };
}

function identityEnv(t, parent) {
  const keyPath = join(parent, "age.key");
  const previous = process.env.CF_STACK_AGE_KEY_FILE;
  process.env.CF_STACK_AGE_KEY_FILE = keyPath;
  t.after(() => {
    if (previous === undefined) delete process.env.CF_STACK_AGE_KEY_FILE;
    else process.env.CF_STACK_AGE_KEY_FILE = previous;
  });
  return keyPath;
}

function childEnv(keyPath, extra = {}) {
  return { CF_STACK_AGE_KEY: "", CF_STACK_AGE_KEY_FILE: keyPath, ...extra };
}

const deployEnv = (keyPath, extra = {}) =>
  childEnv(keyPath, {
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    CLOUDFLARE_API_TOKEN: "fake-token",
    TF_STATE_BUCKET: "fake-state",
    AWS_ACCESS_KEY_ID: "fake-id",
    AWS_SECRET_ACCESS_KEY: "fake-secret",
    GITHUB_REF: "refs/heads/main",
    ...extra,
  });

test("secret declarations drive schema, types and binding conflicts", async (t) => {
  const { root } = await fixture(t);
  await addSecret({ directory: root, name: "API_KEY" });
  assert.deepEqual((await loadProject(root)).secrets, ["API_KEY"]);
  assert.match(await readFile(join(root, "src/env.d.ts"), "utf8"), /API_KEY: string;/);
  const schema = JSON.parse(await readFile(join(root, "resources.schema.json"), "utf8"));
  assert.ok(schema.properties.secrets);

  await addSecret({ directory: root, name: "API_KEY" });
  assert.deepEqual((await loadProject(root)).secrets, ["API_KEY"]);
  await assert.rejects(
    addResource({ directory: root, type: "kv", binding: "API_KEY" }),
    /conflicts with a declared secret/,
  );

  assert.throws(() => withSecret(createManifest("test-project"), "VITE_PUBLIC"), /public/);
  assert.throws(() => withSecret(createManifest("test-project"), "CF_STACK_X"), /reserved/);
  assert.throws(() => withSecret(createManifest("test-project"), "lower_case"), /uppercase/);
  assert.throws(
    () => withSecret(createManifest("test-project", "private", "frontend"), "ASSETS"),
    /reserved/,
  );
});

test("seal encrypts, unseal restores, and reports expose names only", async (t) => {
  const { parent, root } = await fixture(t);
  const keyPath = identityEnv(t, parent);
  const { recipient } = await generateIdentityFile({ path: keyPath });
  await writeFile(join(root, ".env.recipients"), `${recipient}\n`);
  await addSecret({ directory: root, name: "API_KEY" });
  const original = `API_KEY="${sentinel} $dollar"\nVITE_PUBLIC_NAME=public-value\n`;
  await writeFile(join(root, ".env"), original);

  const sealed = await sealEnv({ root });
  assert.deepEqual(sealed.keys, ["API_KEY", "VITE_PUBLIC_NAME"]);
  const ciphertext = await readFile(join(root, ".env.age"), "utf8");
  assert.doesNotMatch(ciphertext, new RegExp(sentinel));
  const meta = await readMeta(root);
  assert.deepEqual(meta.keys, ["API_KEY", "VITE_PUBLIC_NAME"]);
  assert.doesNotMatch(JSON.stringify(meta), new RegExp(sentinel));

  await rm(join(root, ".env"));
  assert.deepEqual((await unsealEnv({ root })).keys, ["API_KEY", "VITE_PUBLIC_NAME"]);
  assert.deepEqual(parseEnv(await readFile(join(root, ".env"), "utf8")), parseEnv(original));
  assert.equal((await stat(join(root, ".env"))).mode & 0o777, 0o600);

  const { identity: otherIdentity } = await generateTransientIdentity();
  const otherKeyPath = join(parent, "other.key");
  await writeFile(otherKeyPath, `${otherIdentity}\n`);
  process.env.CF_STACK_AGE_KEY_FILE = otherKeyPath;
  try {
    await assert.rejects(
      unsealEnv({ root, force: true }),
      (error) => error.code === "DECRYPT_FAILED",
    );
  } finally {
    process.env.CF_STACK_AGE_KEY_FILE = keyPath;
  }

  const checked = summarizeCheck(await checkEnv({ root }));
  assert.equal(checked.ok, true);
  assert.doesNotMatch(JSON.stringify(checked), new RegExp(sentinel));
});

test("seal refuses a .env tracked by git", async (t) => {
  const { parent, root } = await fixture(t);
  identityEnv(t, parent);
  const { recipient } = await generateIdentityFile({ path: join(parent, "age.key") });
  await writeFile(join(root, ".env.recipients"), `${recipient}\n`);
  await writeFile(join(root, ".env"), "API_KEY=value\n");
  await run("git", ["init", "-q"], { cwd: root });
  await run("git", ["add", "-f", ".env"], { cwd: root });
  await assert.rejects(sealEnv({ root }), (error) => error.code === "ENV_TRACKED");
});

test("env init creates a backed-up identity, is idempotent and guards public repositories", async (t) => {
  const { parent, root } = await fixture(t, { visibility: "public" });
  const keyPath = identityEnv(t, parent);
  await assert.rejects(initEnv({ directory: root }), (error) => error.code === "PUBLIC_REPOSITORY");
  const first = await initEnv({ directory: root, allowPublic: true });
  assert.equal(first.identityCreated, true);
  assert.equal((await stat(keyPath)).mode & 0o777, 0o600);
  const second = await initEnv({ directory: root, allowPublic: true });
  assert.equal(second.identityCreated, false);
  assert.deepEqual(second.recipients, first.recipients);
  assert.deepEqual(second.recipients.length, 1);

  await writeFile(join(root, ".env"), "VITE_PUBLIC_NAME=public-value\n");
  await assert.rejects(sealEnv({ root }), (error) => error.code === "PUBLIC_REPOSITORY");
  assert.equal((await sealEnv({ root, allowPublic: true })).dryRun, false);
});

test("check reports drift and undeclared keys without including values", async (t) => {
  const { parent, root } = await fixture(t);
  const keyPath = identityEnv(t, parent);
  const { recipient } = await generateIdentityFile({ path: keyPath });
  await writeFile(join(root, ".env.recipients"), `${recipient}\n`);
  await addSecret({ directory: root, name: "API_KEY" });
  await writeFile(join(root, ".env"), `API_KEY=${sentinel}\n`);
  await sealEnv({ root });
  await writeFile(
    join(root, ".env"),
    `API_KEY=changed-${sentinel}\nUNDECLARED_KEY=other-${sentinel}\n`,
  );

  const checked = summarizeCheck(await checkEnv({ root }));
  assert.deepEqual(checked.changed, ["API_KEY"]);
  assert.deepEqual(checked.undeclared, ["UNDECLARED_KEY"]);
  assert.equal(checked.ok, true);
  assert.doesNotMatch(JSON.stringify(checked), new RegExp(sentinel));

  await writeFile(join(root, ".env"), `UNDECLARED_KEY=other-${sentinel}\n`);
  const missing = summarizeCheck(await checkEnv({ root }));
  assert.deepEqual(missing.missing, ["API_KEY"]);
  assert.doesNotMatch(JSON.stringify(missing), new RegExp(sentinel));
});

test("scanBuilt reports file names only", async (t) => {
  const { root } = await fixture(t);
  const file = join(root, ".cloudflare/output/v1/bundle.js");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `const leaked = "${sentinel}";`);
  const found = await scanBuilt(root, { API_KEY: sentinel });
  assert.deepEqual(found, [".cloudflare/output/v1/bundle.js"]);
  assert.doesNotMatch(JSON.stringify(found), new RegExp(sentinel));
});

test("CLI env flow never accepts or echoes values", async (t) => {
  const { parent, root } = await fixture(t);
  const keyPath = identityEnv(t, parent);
  const env = childEnv(keyPath);
  const invoke = (args, input) =>
    run(process.execPath, [cli, ...args, "--directory", root, "--json"], {
      cwd: root,
      env,
      input,
      allowFailure: true,
    });

  assert.equal((await invoke(["env", "init"])).code, 0);
  assert.equal((await invoke(["add", "secret", "API_KEY"])).code, 0);
  const set = await invoke(["env", "set", "API_KEY", "--stdin"], `${sentinel}\n`);
  assert.equal(set.code, 0);
  assert.doesNotMatch(set.stdout + set.stderr, new RegExp(sentinel));

  const rejected = await invoke(["env", "set", "API_KEY", sentinel]);
  assert.notEqual(rejected.code, 0);
  assert.doesNotMatch(rejected.stdout + rejected.stderr, new RegExp(sentinel));

  const sealed = await invoke(["env", "seal"]);
  assert.equal(sealed.code, 0);
  assert.doesNotMatch(sealed.stdout + sealed.stderr, new RegExp(sentinel));
  assert.doesNotMatch(await readFile(join(root, ".env.age"), "utf8"), new RegExp(sentinel));

  const shown = await invoke(["env", "show"]);
  assert.equal(shown.code, 0);
  assert.match(shown.stdout, /API_KEY/);
  assert.doesNotMatch(shown.stdout + shown.stderr, new RegExp(sentinel));

  const checked = await invoke(["env", "check"]);
  assert.equal(checked.code, 0);
  assert.doesNotMatch(checked.stdout + checked.stderr, new RegExp(sentinel));

  await rm(join(root, ".env"));
  const unsealed = await invoke(["env", "unseal"]);
  assert.equal(unsealed.code, 0);
  assert.match(await readFile(join(root, ".env"), "utf8"), new RegExp(sentinel));
});

test("generated scripts/env.mjs works without cf-stack installed", async (t) => {
  const { parent, root } = await fixture(t);
  const keyPath = identityEnv(t, parent);
  await symlink(join(repoRoot, "node_modules"), join(root, "node_modules"), "dir");
  const env = childEnv(keyPath);
  assert.equal(
    (
      await run(process.execPath, [cli, "env", "init", "--directory", root, "--json"], {
        cwd: root,
        env,
      })
    ).code,
    0,
  );
  await addSecret({ directory: root, name: "API_KEY" });
  await writeFile(join(root, ".env"), `API_KEY=${sentinel}\n`);

  const sealed = await run(process.execPath, ["scripts/env.mjs", "seal"], { cwd: root, env });
  assert.equal(sealed.code, 0);
  assert.doesNotMatch(sealed.stdout + sealed.stderr, new RegExp(sentinel));
  await rm(join(root, ".env"));
  const unsealed = await run(process.execPath, ["scripts/env.mjs", "unseal"], { cwd: root, env });
  assert.equal(unsealed.code, 0);
  assert.match(await readFile(join(root, ".env"), "utf8"), new RegExp(sentinel));
  const checked = await run(process.execPath, ["scripts/env.mjs", "check"], {
    cwd: root,
    env,
    allowFailure: true,
  });
  assert.equal(checked.code, 0);
  assert.doesNotMatch(checked.stdout + checked.stderr, new RegExp(sentinel));
});

test("deployment refuses unreadable sealed env, mixed sources and undeclared keys", async (t) => {
  const { parent, root } = await fixture(t);
  const keyPath = identityEnv(t, parent);
  const deploy = (extra) =>
    run(process.execPath, ["scripts/deploy.mjs"], {
      cwd: root,
      allowFailure: true,
      env: deployEnv(keyPath, extra),
    });

  await writeFile(join(root, ".env.age"), "not-a-real-age-file\n");
  const missingIdentity = await deploy({ CF_STACK_AGE_KEY_FILE: join(parent, "absent.key") });
  assert.notEqual(missingIdentity.code, 0);
  assert.match(missingIdentity.stderr, /no age identity/);
  assert.doesNotMatch(missingIdentity.stdout + missingIdentity.stderr, new RegExp(sentinel));

  const conflict = await deploy({ CF_STACK_WORKER_SECRETS: JSON.stringify({ API_KEY: sentinel }) });
  assert.notEqual(conflict.code, 0);
  assert.match(conflict.stderr, /one source of truth/);
  assert.doesNotMatch(conflict.stdout + conflict.stderr, new RegExp(sentinel));

  await symlink(join(repoRoot, "node_modules"), join(root, "node_modules"), "dir");
  const { recipient } = await generateIdentityFile({ path: keyPath });
  await writeFile(join(root, ".env.recipients"), `${recipient}\n`);
  await addSecret({ directory: root, name: "API_KEY" });
  await writeFile(join(root, ".env"), "VITE_PUBLIC_NAME=public-value\n");
  await sealEnv({ root });

  const missingSecret = await run(process.execPath, ["scripts/deploy.mjs"], {
    cwd: root,
    allowFailure: true,
    env: deployEnv(keyPath, { CF_STACK_AGE_KEY: await readFile(keyPath, "utf8") }),
  });
  assert.notEqual(missingSecret.code, 0);
  assert.match(missingSecret.stderr, /Missing: API_KEY/);
  assert.doesNotMatch(missingSecret.stdout + missingSecret.stderr, new RegExp(sentinel));
});

test("dry-run never creates an identity or restores .env", async (t) => {
  const { parent, root } = await fixture(t);
  const keyPath = identityEnv(t, parent);
  const preview = await keygen({ directory: root, dryRun: true });
  assert.equal(preview.exists, false);
  await assert.rejects(stat(keyPath), (error) => error.code === "ENOENT");

  const { recipient } = await generateIdentityFile({ path: keyPath });
  await writeFile(join(root, ".env.recipients"), `${recipient}\n`);
  await writeFile(join(root, ".env"), `API_KEY=${sentinel}\n`);
  await sealEnv({ root });
  await rm(join(root, ".env"));
  const unsealed = await unsealEnv({ root, dryRun: true });
  assert.deepEqual(unsealed, { dryRun: true, keys: ["API_KEY"] });
  await assert.rejects(stat(join(root, ".env")), (error) => error.code === "ENOENT");
});

test("projects created before the sealed workflow are refused instead of half-upgraded", async (t) => {
  const { root } = await fixture(t);
  await writeFile(
    join(root, "scripts/manifest.mjs"),
    "export function validateManifest(value) { return value; }\n",
  );
  await assert.rejects(
    addSecret({ directory: root, name: "API_KEY" }),
    (error) => error.code === "ENV_UPGRADE_REQUIRED",
  );
  assert.deepEqual((await loadProject(root)).secrets, []);

  await writeFile(join(root, ".env.age"), "ciphertext-placeholder\n");
  await writeFile(
    join(root, "scripts/deploy.mjs"),
    "// legacy deploy without sealed environment support\n",
  );
  await assert.rejects(
    ciKey({ directory: root, repo: "owner/name", yes: true }),
    (error) => error.code === "ENV_UPGRADE_REQUIRED",
  );
});

test("setup warns when a sealed environment has no production AGE_KEY", async (t) => {
  const { root } = await fixture(t);
  await writeFile(join(root, ".env.age"), "ciphertext-placeholder\n");
  const plan = await setupPlan({ directory: root, account: "a".repeat(32), repo: "owner/name" });
  assert.equal(plan.envSealed, true);
  assert.ok(plan.warnings.some((warning) => warning.includes("AGE_KEY")));
});
