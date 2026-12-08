import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { addSecret, createProject, loadProject } from "../dist/project.mjs";
import { run } from "../dist/process.mjs";
import { sharedStagingResourceName } from "../dist/manifest.mjs";

const stagingAccount = "a".repeat(32);
const productionAccount = "b".repeat(32);
const revision = "c".repeat(40);
const mainRevision = "d".repeat(40);

async function fixture(t) {
  const parent = await mkdtemp(join(tmpdir(), "cf-stack-staging-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "app");
  await createProject({
    name: "test-app",
    directory: root,
    template: "web-app",
    resources: ["d1:DB"],
  });
  await addSecret({ directory: root, name: "API_KEY" });
  const manifest = await loadProject(root);
  await writeFile(join(root, "migrations/DB/0001.sql"), "CREATE TABLE demo (id INTEGER);\n");
  const bin = join(root, "node_modules", ".bin");
  await mkdir(bin, { recursive: true });
  const appSecret = "staging-app-secret-sentinel";
  const token = "staging-transport-token-sentinel";
  for (const binary of ["terraform", "cf", "npm"]) {
    await writeFile(
      join(bin, binary),
      `#!/usr/bin/env node
import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
const env = process.env;
const binary = ${JSON.stringify(binary)};
const args = process.argv.slice(2);
const action = binary === "terraform" ? args[1] : args[0];
const name = env.TF_VAR_cf_stack_shared_staging === "true" && !env.MOCK_PRODUCTION_NAME
  ? ${JSON.stringify(sharedStagingResourceName(manifest.project.id, "DB", manifest.resources.DB.name))}
  : ${JSON.stringify(manifest.resources.DB.name)};
assert.equal(env.CF_STACK_STAGING_APP_VALUES, undefined);
assert.equal(env.CF_STACK_AGE_KEY, undefined);
assert.equal(env.CF_STACK_WORKER_SECRETS, undefined);
const cloud = binary === "cf" || ["init", "plan", "show", "apply", "output"].includes(action);
assert.equal(Boolean(env.CLOUDFLARE_API_TOKEN), cloud);
assert.equal(Boolean(env.AWS_SECRET_ACCESS_KEY), cloud && binary === "terraform");
if (binary === "npm") assert.equal(env.VITE_TITLE, "Staging UI");
if (binary === "cf" && action === "deploy") {
  assert.ok(args.includes("--no-provision"));
  const data = JSON.parse(readFileSync(args[args.indexOf("--secrets-file") + 1], "utf8"));
  assert.ok(data.API_KEY && !data.VITE_TITLE);
}
appendFileSync(env.MOCK_TRACE, JSON.stringify({
  binary, args, account: env.CLOUDFLARE_ACCOUNT_ID, worker: env.CF_STACK_WORKER_NAME, revision: env.GITHUB_SHA, name,
}) + "\\n");
if (action === "show") console.log(JSON.stringify({
  format_version: "1.2",
  resource_changes: env.MOCK_DELETE ? [{ address: "cloudflare_d1_database.app", change: { actions: ["delete"] } }] : [],
  planned_values: { root_module: { resources: [{
    address: 'cloudflare_d1_database.app["DB"]', values: { name, account_id: env.CLOUDFLARE_ACCOUNT_ID },
  }] } },
}));
if (action === "output") console.log(JSON.stringify({ cf_stack_bindings: { value: {
  DB: { type: "d1", id: "staging-db-id", name },
} } }));
if (action === env.MOCK_FAIL) {
  console.error(env.CLOUDFLARE_API_TOKEN);
  process.exitCode = 1;
}
`,
      { mode: 0o700 },
    );
  }
  const preload = join(parent, "fetch.mjs");
  await writeFile(
    preload,
    `import assert from "node:assert/strict";
globalThis.fetch = async (url) => {
  const worker = ${JSON.stringify(`${manifest.project.name}-staging-${manifest.project.id.slice(0, 8)}`)};
  if (url.startsWith("https://api.cloudflare.com/")) {
    assert.equal(url, "https://api.cloudflare.com/client/v4/accounts/${stagingAccount}/workers/subdomain");
    return Response.json({ result: { subdomain: "staging-account" } });
  }
  assert.equal(url, \`https://\${worker}.staging-account.workers.dev/health\`);
  return Response.json({ ok: true, projectId: ${JSON.stringify(manifest.project.id)}, revision: "${revision}" });
};
`,
  );
  const trace = join(parent, "trace.jsonl");
  const summary = join(parent, "summary.md");
  const deploy = (extra = {}) =>
    run(process.execPath, ["scripts/deploy.mjs", "--staging"], {
      cwd: root,
      allowFailure: true,
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        NODE_OPTIONS: `--import=${preload}`,
        GITHUB_REF: "refs/heads/main",
        GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_SHA: mainRevision,
        GITHUB_STEP_SUMMARY: summary,
        CLOUDFLARE_ACCOUNT_ID: stagingAccount,
        CLOUDFLARE_API_TOKEN: token,
        TF_STATE_BUCKET: "dedicated-staging-state",
        AWS_ACCESS_KEY_ID: "staging-access-id",
        AWS_SECRET_ACCESS_KEY: "staging-state-secret",
        CF_STACK_PRODUCTION_ACCOUNT_ID: productionAccount,
        CF_STACK_STAGING_REVISION: revision,
        CF_STACK_STAGING_APP_VALUES: JSON.stringify({
          API_KEY: appSecret,
          VITE_TITLE: "Staging UI",
        }),
        CF_STACK_AGE_KEY: "unusable-production-key",
        CF_STACK_WORKER_SECRETS: "unusable-production-values",
        MOCK_TRACE: trace,
        ...extra,
      },
    });
  // Staging must not attempt to decrypt production's committed environment.
  await writeFile(join(root, ".env.age"), "unusable production ciphertext");
  return { root, trace, summary, deploy, manifest, appSecret, token };
}

test("staging workflow opts in from main, pins a candidate, and uses a separate environment", async () => {
  const workflow = parse(
    await readFile(
      new URL("../templates/base/.github/workflows/staging.yml", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.equal(workflow.concurrency.group, "staging");
  assert.equal(workflow.jobs.deploy.environment, "staging");
  assert.match(workflow.jobs.deploy.if, /refs\/heads\/main.*CF_STACK_STAGING_ENABLED/);
  const steps = workflow.jobs.deploy.steps;
  assert.equal(
    steps.find((step) => step.uses?.startsWith("actions/checkout")).with.ref,
    "${{ inputs.revision }}",
  );
  assert.match(
    steps.find((step) => step.name === "Verify checked-out revision").run,
    /git rev-parse HEAD/,
  );
  assert.equal(
    steps.at(-1).env.CLOUDFLARE_API_TOKEN,
    "${{ secrets.STAGING_CLOUDFLARE_API_TOKEN }}",
  );
});

test("generated web app stages its D1 migration and verifies the candidate revision", async (t) => {
  const { deploy, trace, summary, manifest } = await fixture(t);
  const result = await deploy();
  assert.equal(result.code, 0, result.stderr);
  const calls = (await readFile(trace, "utf8")).trim().split("\n").map(JSON.parse);
  const worker = `${manifest.project.name}-staging-${manifest.project.id.slice(0, 8)}`;
  assert.ok(
    calls.every(
      (call) =>
        call.account === stagingAccount && call.worker === worker && call.revision === revision,
    ),
  );
  assert.ok(calls[0].args.includes("-backend-config=key=staging.tfstate"));
  assert.ok(calls[0].args.includes("-backend-config=bucket=dedicated-staging-state"));
  const cfCalls = calls.filter((call) => call.binary === "cf");
  assert.deepEqual(cfCalls[0].args.slice(0, 4), ["d1", "migrations", "apply", "staging-db-id"]);
  assert.equal(cfCalls[1].args[0], "deploy");
  const report = await readFile(summary, "utf8");
  assert.match(report, /Staging deployment\n- Verified/);
  assert.ok(report.includes(`https://${worker}.staging-account.workers.dev`));
  assert.ok(report.includes(`Revision observed on \`/health\`: \`${revision}\``));
  assert.ok(!report.includes(mainRevision));
});

test("staging rejects unconfigured account sharing and does not allow destructive overrides", async (t) => {
  const { deploy, trace } = await fixture(t);
  const wrongAccount = await deploy({ CF_STACK_PRODUCTION_ACCOUNT_ID: stagingAccount });
  assert.match(wrongAccount.stderr, /account setup does not match/);
  await assert.rejects(readFile(trace), { code: "ENOENT" });
  const wrongRevision = await deploy({ CF_STACK_STAGING_REVISION: "feature" });
  assert.match(wrongRevision.stderr, /full lowercase commit SHA/);
  await assert.rejects(readFile(trace), { code: "ENOENT" });
  const destructive = await deploy({
    MOCK_DELETE: "1",
    CF_STACK_ALLOW_DESTRUCTIVE: "true",
    CF_STACK_CONFIRM_PROJECT: "test-app",
  });
  assert.match(destructive.stderr, /DESTRUCTIVE_CHANGE/);
  assert.doesNotMatch(await readFile(trace, "utf8"), /"apply"|"migrations"|"deploy"/);
});

test("shared-account staging rejects production resource names and migrates its own database", async (t) => {
  const { deploy, trace, manifest } = await fixture(t);
  const shared = {
    CF_STACK_PRODUCTION_ACCOUNT_ID: stagingAccount,
    CF_STACK_STAGING_SHARED_ACCOUNT: "true",
    TF_STATE_BUCKET: `${manifest.project.name}-staging-tfstate-${manifest.project.id.slice(0, 8)}`,
  };
  const wrongBucket = await deploy({ ...shared, TF_STATE_BUCKET: "production-state" });
  assert.match(wrongBucket.stderr, /requires its own configured state bucket/);
  await assert.rejects(readFile(trace), { code: "ENOENT" });
  const wrongName = await deploy({ ...shared, MOCK_PRODUCTION_NAME: "1" });
  assert.match(wrongName.stderr, /does not isolate DB/);
  assert.doesNotMatch(await readFile(trace, "utf8"), /"apply"|"migrations"|"deploy"/);
  const result = await deploy(shared);
  assert.equal(result.code, 0, result.stderr);
  const calls = (await readFile(trace, "utf8")).trim().split("\n").map(JSON.parse);
  const migration = calls.find(({ args }) => args[0] === "d1");
  assert.deepEqual(migration.args.slice(0, 4), ["d1", "migrations", "apply", "staging-db-id"]);
  assert.equal(
    migration.name,
    sharedStagingResourceName(manifest.project.id, "DB", manifest.resources.DB.name),
  );
});
test("migration failure identifies partial writes without exposing credentials or publishing", async (t) => {
  const { deploy, summary, trace, appSecret, token } = await fixture(t);
  const result = await deploy({ MOCK_FAIL: "d1" });
  assert.notEqual(result.code, 0);
  const report = await readFile(summary, "utf8");
  assert.match(report, /Failed during: D1 migrations/);
  assert.match(report, /Terraform apply: Completed/);
  assert.match(report, /D1 migrations: Started; may have changed/);
  assert.match(report, /Worker publish: Not started/);
  assert.doesNotMatch(await readFile(trace, "utf8"), /"deploy"/);
  assert.ok(
    ![token, appSecret].some((value) => (result.stdout + result.stderr + report).includes(value)),
  );
});
