import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import { createProject } from "../dist/project.mjs";
import { run } from "../dist/process.mjs";

test("Preview builds candidates without credentials and publishes or cleans up trusted output", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cf-stack-preview-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const trusted = join(root, "trusted");
  const { projectId } = await createProject({ name: "test-worker", directory: trusted });
  const workflow = parse(await readFile(join(trusted, ".github/workflows/preview.yml"), "utf8"));
  const build = parse(await readFile(join(trusted, ".github/workflows/preview-build.yml"), "utf8"));
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(Object.keys(build.on), ["pull_request"]);
  assert.ok(build.on.pull_request.types.includes("closed"));
  assert.ok(build.on.pull_request.types.includes("edited"));
  assert.equal(build.on.pull_request.branches, undefined);
  assert.doesNotMatch(JSON.stringify(build), /secrets\./);
  assert.deepEqual(workflow.on.workflow_run.workflows, [build.name]);
  assert.ok(workflow.on.schedule.length);
  assert.ok(Object.values(workflow.jobs).some((job) => job.environment === "staging"));
  const account = "b".repeat(32);
  const revision = "c".repeat(40);
  const worker = `test-worker-staging-${projectId.slice(0, 8)}`;
  const candidate = join(root, "candidate");
  const output = join(candidate, ".cloudflare/output/v1");
  const workerConfig = join(output, "workers/default/worker.config.json");
  await mkdir(dirname(workerConfig), { recursive: true });
  await writeFile(
    join(output, "config.json"),
    JSON.stringify({ buildContext: { isPreview: true } }),
  );
  const config = {
    name: worker,
    triggers: [],
    env: {
      CF_STACK_PROJECT_ID: { type: "text", value: projectId },
      CF_STACK_REVISION: { type: "text", value: revision },
    },
    manifest: { type: "partial", mainModule: "index.js", modules: {} },
  };
  const cf = join(trusted, "node_modules/.bin/cf");
  await mkdir(dirname(cf), { recursive: true });
  await writeFile(
    cf,
    `#!/usr/bin/env node
import assert from "node:assert/strict";
assert.deepEqual(process.argv.slice(2), ["previews", "deploy", "--prebuilt", "--preview-name", "pr-42"]);
assert.ok(process.env.CLOUDFLARE_API_TOKEN && !process.env.GH_TOKEN && !process.env.AWS_ACCESS_KEY_ID);
console.log(JSON.stringify({ preview_urls: ["https://pr-42.test.workers.dev"] }));
`,
    { mode: 0o700 },
  );
  const preload = join(root, "transport.mjs");
  const trace = join(root, "trace");
  await writeFile(
    preload,
    `
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  appendFileSync(${JSON.stringify(trace)}, (options.method ?? "GET") + " " + url.pathname + "\\n");
  if (url.pathname.endsWith("/pulls/42"))
    return Response.json({
      head: { repo: { full_name: "test/repo" }, sha: "${revision}" },
      base: { ref: process.env.MOCK_BASE ?? "main" },
      state: process.env.MOCK_PR_STATE ?? "open",
      labels: [{ name: "preview" }],
    });
  if (url.pathname.endsWith("/artifacts"))
    return Response.json({ artifacts: [{ name: "preview-output", expired: false }] });
  if (url.pathname.endsWith("/previews"))
    return Response.json({ result: [{ name: "pr-42" }, { name: "manual-preview" }] });
  if (url.pathname.endsWith("/settings"))
    return Response.json({ result: { bindings: [{ name: "CF_STACK_PROJECT_ID", text: "${projectId}" }] } });
  if (options.method === "DELETE") {
    assert.equal(url.pathname, "/client/v4/accounts/${account}/workers/workers/${worker}/previews/pr-42");
    return new Response(null, { status: 404 });
  }
  if (url.pathname.endsWith("/health"))
    return Response.json({ ok: true, projectId: "${projectId}", revision: "${revision}" });
  if (url.pathname.endsWith("/comments"))
    return Response.json(options.method === "POST" ? {} : []);
  throw new Error("Unexpected mocked request");
};
`,
  );
  const summary = join(root, "summary");
  const outputFile = join(root, "outputs");
  const eventFile = join(root, "workflow-run.json");
  await writeFile(
    eventFile,
    JSON.stringify({
      workflow_run: {
        id: 123,
        event: "pull_request",
        path: ".github/workflows/preview-build.yml",
        head_repository: { full_name: "test/repo" },
        head_sha: revision,
        conclusion: "success",
        pull_requests: [{ number: 42 }],
      },
    }),
  );
  const invoke = (extra, command = "publish") =>
    run(process.execPath, [join(trusted, "scripts/preview.mjs"), command], {
      cwd: root,
      env: {
        NODE_OPTIONS: `--import=${preload}`,
        GITHUB_EVENT_NAME: "workflow_run",
        GITHUB_EVENT_PATH: eventFile,
        GITHUB_REF: "refs/heads/main",
        GITHUB_REPOSITORY: "test/repo",
        GITHUB_STEP_SUMMARY: summary,
        GITHUB_OUTPUT: outputFile,
        GH_TOKEN: "synthetic-github-token",
        CLOUDFLARE_API_TOKEN: "synthetic-cloud-token",
        CLOUDFLARE_ACCOUNT_ID: account,
        CF_STACK_PRODUCTION_ACCOUNT_ID: "a".repeat(32),
        CF_STACK_PREVIEW_WORKER: worker,
        PR_NUMBER: "42",
        PR_REVISION: revision,
        CF_STACK_STAGING_ENABLED: "true",
        CF_STACK_PR_PREVIEW_ENABLED: "true",
        CF_STACK_PR_PREVIEW_CLEANUP: "true",
        ...extra,
      },
      allowFailure: true,
    });
  await writeFile(
    workerConfig,
    JSON.stringify({
      ...config,
      env: { ...config.env, DB: { type: "d1", id: "unexpected-database" } },
    }),
  );
  assert.match((await invoke()).stderr, /Only stateless/);
  assert.doesNotMatch(await readFile(trace, "utf8"), /\/health|POST|DELETE/);
  await writeFile(workerConfig, JSON.stringify(config));
  const shared = {
    CF_STACK_PRODUCTION_ACCOUNT_ID: account,
    CF_STACK_STAGING_SHARED_ACCOUNT: "true",
  };
  const selection = await invoke({}, "resolve");
  assert.equal(selection.code, 0, selection.stderr);
  assert.equal(await readFile(outputFile, "utf8"), `mode=publish\npr=42\nrevision=${revision}\n`);
  assert.match(
    (await invoke({ CF_STACK_PRODUCTION_ACCOUNT_ID: account })).stderr,
    /Run setup --staging/,
  );
  const published = await invoke(shared);
  assert.equal(published.code, 0, published.stderr);
  assert.match(await readFile(summary, "utf8"), /verified commit/);
  assert.match(await readFile(trace, "utf8"), /POST \/repos\/test\/repo\/issues\/42\/comments/);
  assert.equal((await invoke({}, "cleanup")).code, 0);
  assert.doesNotMatch(await readFile(trace, "utf8"), /DELETE/);
  const paused = { ...shared, CF_STACK_PR_PREVIEW_ENABLED: "false" };
  for (const state of [{ MOCK_PR_STATE: "closed" }, { MOCK_BASE: "release/next" }]) {
    await writeFile(outputFile, "");
    const selection = await invoke({ ...paused, ...state }, "resolve");
    assert.equal(selection.code, 0, selection.stderr);
    assert.equal(await readFile(outputFile, "utf8"), "mode=cleanup\npr=42\n");
    const cleaned = await invoke({ ...paused, ...state }, "cleanup");
    assert.equal(cleaned.code, 0, cleaned.stderr);
  }
  assert.match(await readFile(summary, "utf8"), /pr-42.*removed/);
  assert.match(await readFile(trace, "utf8"), /DELETE .*\/previews\/pr-42/);
  await writeFile(trace, "");
  const reconciled = await invoke(
    {
      ...paused,
      MOCK_PR_STATE: "closed",
      GITHUB_EVENT_NAME: "schedule",
    },
    "reconcile",
  );
  assert.equal(reconciled.code, 0, reconciled.stderr);
  const requests = await readFile(trace, "utf8");
  assert.match(requests, /DELETE .*\/previews\/pr-42/);
  assert.doesNotMatch(requests, /DELETE .*\/previews\/manual-preview/);
});
