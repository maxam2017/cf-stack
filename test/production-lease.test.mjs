import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createManifest } from "../dist/manifest.mjs";
import { createProject } from "../dist/project.mjs";
import { validateProductionContracts } from "../dist/production-lease.mjs";
import { run } from "../dist/process.mjs";

const deploy = await readFile(
  new URL("../templates/worker/.github/workflows/deploy.yml", import.meta.url),
  "utf8",
);
const guard = await readFile(
  new URL("../templates/worker/.github/workflows/setup-guard.yml", import.meta.url),
  "utf8",
);
const script = await readFile(
  new URL("../templates/worker/scripts/setup-guard.mjs", import.meta.url),
  "utf8",
);
const project = createManifest("guard-worker").project;
const files = { deploy, guard, script, manifest: JSON.stringify({ project }) };
const expected = { guard, script };

test("the shipped guard protocol shares a queued, non-cancelling production mutex", () => {
  assert.doesNotThrow(() => validateProductionContracts(files, expected, project));
  assert.doesNotThrow(() =>
    validateProductionContracts(
      {
        ...files,
        guard: "# A comment does not change semantics\n" + guard,
        script: script.replaceAll("\n", "\r\n"),
      },
      expected,
      project,
    ),
  );
});
test("guard validation rejects secret environments, extra jobs, permissions, and altered checkout sources", () => {
  const changes = [
    guard.replace(/actions\/checkout@[a-f0-9]{40}/, "actions/checkout@v4"),
    guard.replace("contents: read", "contents: write"),
    guard.replace(
      "    name: Hold production lease",
      "    environment: production\n    name: Hold production lease",
    ),
    guard.replace(
      "      CF_STACK_LEASE_ID:",
      "      CLOUD_KEY: ${{ secrets.SOMETHING }}\n      CF_STACK_LEASE_ID:",
    ),
    guard.replace(
      "          persist-credentials: false",
      "          repository: someone/else\n          persist-credentials: false",
    ),
    guard + "\n  extra:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo unsafe\n",
    guard.replace("  queue: max\n", ""),
  ];
  for (const modified of changes) {
    assert.throws(
      () => validateProductionContracts({ ...files, guard: modified }, expected, project),
      { code: "PRODUCTION_GUARD_REQUIRED" },
    );
  }
});
test("deployment queue policy, project identity, and guard lifetime are part of the contract", () => {
  for (const modified of [
    { ...files, deploy: deploy.replace("  queue: max\n", "") },
    { ...files, deploy: deploy.replace("cancel-in-progress: false", "cancel-in-progress: true") },
    { ...files, manifest: JSON.stringify({ project: createManifest("foreign-worker").project }) },
    { ...files, script: script.replace("25 * 60_000", "1") },
    { ...files, guard: "jobs: [invalid yaml" },
  ])
    assert.throws(() => validateProductionContracts(modified, expected, project), {
      code: "PRODUCTION_GUARD_REQUIRED",
    });
});
test("standalone guard validates an exact project/lease identity without cloud credentials", async (t) => {
  const parent = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-guard-script-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, "project");
  const created = await createProject({ name: "guard-worker", directory });
  const env = {
    GITHUB_REF: "refs/heads/main",
    CF_STACK_PROJECT_ID: created.projectId,
    CF_STACK_LEASE_ID: createManifest("lease-worker").project.id,
  };
  const success = await run(process.execPath, ["scripts/setup-guard.mjs", "--check"], {
    cwd: directory,
    env,
  });
  assert.equal(success.code, 0);
  const failed = await run(process.execPath, ["scripts/setup-guard.mjs", "--check"], {
    cwd: directory,
    allowFailure: true,
    env: { ...env, CF_STACK_PROJECT_ID: "not-the-project" },
  });
  assert.notEqual(failed.code, 0);
  assert.match(failed.stderr, /Invalid setup lease identity/);
});
