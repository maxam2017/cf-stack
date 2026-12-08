import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  writeFile,
  rm,
  symlink,
  link,
  stat,
  readdir,
  cp,
  mkdir,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createProject } from "../dist/project.mjs";
import { initEnv, setValue, unsetValue } from "../dist/env-commands.mjs";
import { generateIdentityFile, sealEnv, unsealEnv, writeManagedFile } from "../dist/envfile.mjs";
import { run } from "../dist/process.mjs";
import { checkSecurityPolicy } from "../scripts/security-policy.mjs";
import { extractReleaseNotes } from "../scripts/release-notes.mjs";
import { main } from "../dist/cli.mjs";

async function fixture(t) {
  const parent = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-security-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "project");
  await createProject({ name: "security-example", directory: root });
  const previous = {
    CF_STACK_AGE_KEY: process.env.CF_STACK_AGE_KEY,
    CF_STACK_AGE_KEY_FILE: process.env.CF_STACK_AGE_KEY_FILE,
  };
  delete process.env.CF_STACK_AGE_KEY;
  const keyPath = join(parent, "age.key");
  process.env.CF_STACK_AGE_KEY_FILE = keyPath;
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const { recipient } = await generateIdentityFile({ path: keyPath });
  await writeFile(join(root, ".env.recipients"), recipient + "\n");
  await writeFile(join(root, ".env"), "VITE_AUDIT=public-placeholder\n");
  return { parent, root };
}

const unsafePath = (error) => error.code === "UNSAFE_PATH";

test("managed environment operations reject symbolic and hard-linked outputs", async (t) => {
  const cases = [
    [".env.age", ({ root }) => sealEnv({ root })],
    [".env.age.meta.json", ({ root }) => sealEnv({ root })],
    [".env", ({ root }) => unsealEnv({ root, force: true }), true],
    [".env", ({ root }) => setValue({ directory: root, name: "VITE_AUDIT", value: "public-new" })],
    [
      ".env.example",
      ({ root }) => setValue({ directory: root, name: "VITE_AUDIT", value: "public-new" }),
    ],
    [".env.example", ({ root }) => unsetValue({ directory: root, name: "VITE_AUDIT" })],
    [".env.recipients", ({ root }) => initEnv({ directory: root })],
    [
      "../age.key",
      ({ parent }) => generateIdentityFile({ path: join(parent, "age.key"), force: true }),
    ],
  ];
  for (const [filename, operation, sealed] of cases) {
    for (const kind of ["symlink", "hardlink"]) {
      await t.test(`${filename} ${kind} is rejected`, async (t) => {
        const context = await fixture(t);
        if (sealed) await sealEnv({ root: context.root });
        const outside = join(context.parent, "outside");
        await writeFile(outside, "untouched\n", { mode: 0o644 });
        const destination = join(context.root, filename);
        await rm(destination, { force: true });
        await (kind === "symlink" ? symlink : link)(outside, destination);
        await assert.rejects(operation(context), unsafePath);
        assert.equal((await readFile(outside, "utf8")) === "untouched\n", true);
        assert.equal((await stat(outside)).mode & 0o777, 0o644);
      });
    }
  }
});

test("forced unseal replaces a permissive regular file with mode 0600 and cleans temporary files", async (t) => {
  const { root } = await fixture(t);
  await sealEnv({ root });
  await writeFile(join(root, ".env"), "old\n");
  await unsealEnv({ root, force: true });
  assert.equal((await stat(join(root, ".env"))).mode & 0o777, 0o600);
  assert.equal(
    (await readdir(root)).some((name) => name.endsWith(".tmp")),
    false,
  );
});

test("subprocesses do not inherit cloud credentials but explicit transport overrides work", async (t) => {
  const names = [
    "CF_STACK_BOOTSTRAP_TOKEN",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_API_KEY",
    "CF_STACK_AGE_KEY",
    "CF_STACK_AGE_KEY_FILE",
    "AGE_KEY",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "CF_STACK_WORKER_SECRETS",
    "CF_STACK_STAGING_APP_VALUES",
  ];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  for (const name of names) process.env[name] = "synthetic-audit-marker";
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const script = `const names = ${JSON.stringify(names)};
    process.stdout.write(JSON.stringify(names.filter(name => process.env[name] !== undefined)));`;
  const clean = await run(process.execPath, ["-e", script]);
  assert.deepEqual(JSON.parse(clean.stdout), []);
  const explicit = await run(process.execPath, ["-e", script], {
    env: { CLOUDFLARE_API_TOKEN: "synthetic-explicit-marker" },
  });
  assert.deepEqual(JSON.parse(explicit.stdout), ["CLOUDFLARE_API_TOKEN"]);
});

test("managed-file publication never clobbers a concurrent create or follows linked parents", async (t) => {
  const { parent, root } = await fixture(t);
  const target = join(root, "exclusive");
  const results = await Promise.allSettled([
    writeManagedFile(target, "first", { overwrite: false }),
    writeManagedFile(target, "second", { overwrite: false }),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.equal(["first", "second"].includes(await readFile(target, "utf8")), true);
  const alias = join(parent, "alias");
  await symlink(root, alias);
  await assert.rejects(writeManagedFile(join(alias, "unwanted"), "public"), unsafePath);
  const directory = join(root, "not-a-file");
  await mkdir(directory);
  await assert.rejects(writeManagedFile(directory, "public"), unsafePath);
  assert.equal(
    (await readdir(root)).some((name) => name.endsWith(".tmp")),
    false,
  );
});

test("add secret refuses linked .env.example before changing the manifest", async (t) => {
  const { parent, root } = await fixture(t);
  const outside = join(parent, "outside-example");
  await writeFile(outside, "untouched\n");
  await rm(join(root, ".env.example"));
  await symlink(outside, join(root, ".env.example"));
  await assert.rejects(
    main(["add", "secret", "API_KEY", "--directory", root, "--json"], { onResult() {} }),
    unsafePath,
  );
  const manifest = JSON.parse(await readFile(join(root, "resources.json"), "utf8"));
  assert.deepEqual(manifest.secrets, []);
  assert.equal((await readFile(outside, "utf8")) === "untouched\n", true);
  const executable = new URL("../bin/cf-stack.js", import.meta.url);
  const cli = await run(
    process.execPath,
    [
      fileURLToPath(executable),
      "env",
      "set",
      "VITE_AUDIT",
      "--stdin",
      "--directory",
      root,
      "--json",
    ],
    { input: "public-new", allowFailure: true },
  );
  assert.equal(cli.code, 6);
  assert.equal(JSON.parse(cli.stdout).error.code, "UNSAFE_PATH");
});

test("release policy rejects mutable actions, shell interpolation and missing security/provenance gates", async (t) => {
  const { parent } = await fixture(t);
  const base = join(parent, "policy");
  for (const directory of [".github/workflows", "templates/base/.github/workflows"]) {
    await cp(new URL(`../${directory}/`, import.meta.url), join(base, directory), {
      recursive: true,
    });
  }
  assert.ok((await checkSecurityPolicy(base)).actions > 0);
  const path = join(base, ".github/workflows/publish.yml");
  const original = await readFile(path, "utf8");
  for (const mutated of [
    original.replace(/actions\/checkout@[a-f0-9]{40}/, "actions/checkout@v7"),
    original.replace("--provenance", ""),
    original.replace("needs: security", "needs: other"),
    original.replace("npm ci", "echo ${{ github.event.pull_request.title }}"),
    original.replace("contents: write", "contents: read"),
    original.replace("gh release create", "echo skipped"),
  ]) {
    await writeFile(path, mutated);
    await assert.rejects(checkSecurityPolicy(base));
  }
});

test("release notes come from the current version section", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const source = await readFile(new URL("../docs/release.md", import.meta.url), "utf8");
  const notes = extractReleaseNotes(source, pkg.version);
  assert.match(notes, /Breaking:/);
  assert.throws(() => extractReleaseNotes(source, "0.0.0-missing"), /Missing/);
  assert.throws(() => extractReleaseNotes("## 1.0.0\n## 2.0.0\n", "1.0.0"), /no release notes/);
});

test("generated standalone env commands reject linked seal and forced-unseal destinations", async (t) => {
  const { parent, root } = await fixture(t);
  await sealEnv({ root });
  const outside = join(parent, "outside-standalone");
  await writeFile(outside, "untouched\n");
  await rm(join(root, ".env"));
  await symlink(outside, join(root, ".env"));
  const env = { CF_STACK_AGE_KEY_FILE: join(parent, "age.key") };
  const unseal = await run(process.execPath, ["scripts/env.mjs", "unseal", "--force"], {
    cwd: root,
    env,
    allowFailure: true,
  });
  assert.equal(unseal.code, 1);
  assert.equal(JSON.parse(unseal.stderr).code, "UNSAFE_PATH");
  await rm(join(root, ".env"));
  await writeFile(join(root, ".env"), "VITE_AUDIT=public-placeholder\n");
  await rm(join(root, ".env.age"));
  await symlink(outside, join(root, ".env.age"));
  const seal = await run(process.execPath, ["scripts/env.mjs", "seal"], {
    cwd: root,
    env,
    allowFailure: true,
  });
  assert.equal(seal.code, 1);
  assert.equal(JSON.parse(seal.stderr).code, "UNSAFE_PATH");
  assert.equal((await readFile(outside, "utf8")) === "untouched\n", true);
});
