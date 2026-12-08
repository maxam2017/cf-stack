import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProject, addResource } from "../dist/project.mjs";
import { setupProject, deploymentPermissions, resolvePermissions } from "../dist/setup.mjs";
import { createManifest } from "../dist/manifest.mjs";
import { verifyR2 } from "../dist/r2.mjs";
import { atomicJson } from "../dist/files.mjs";

async function fixture(t) {
  const parent = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-setup-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "project");
  await createProject({ name: "test-worker", directory: root });
  return root;
}
function cloud() {
  const state = {
    calls: [],
    repo: null,
    environment: null,
    policies: [],
    stagingPolicies: [],
    variables: {},
    secrets: {},
    tokens: [],
    bucket: null,
    createdTokens: 0,
    guardRuns: [],
    runListFailures: 0,
  };
  const json = (data) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
  const missing = () => ({ code: 1, stdout: "", stderr: "HTTP 404 Not Found" });
  const observeGuards = () => {
    state.guardReads = (state.guardReads ?? 0) + 1;
    if (state.startGuardAfterReads && state.guardReads >= state.startGuardAfterReads) {
      state.guardRuns
        .filter((run) => run.status === "queued")
        .forEach((run) => {
          run.status = "in_progress";
        });
    }
  };
  const permissions = [
    "Workers Scripts Write",
    "Account Settings Read",
    "Workers KV Storage Write",
    "D1 Write",
    "Workers R2 Storage Write",
    "Workers R2 Storage Bucket Item Write",
  ].map((name, index) => ({
    name,
    id: `permission-${index}`,
    is_selectable: name !== "Account Settings Read",
  }));
  const exec = async (command, args, options = {}) => {
    state.calls.push({ command, args, input: options.input });
    const credentialWrite =
      (command.endsWith("/cf") &&
        args[0] === "accounts" &&
        ["create", "delete"].includes(args[2])) ||
      (command === "gh" && ["secret", "variable"].includes(args[0]));
    if (state.requireGuard && state.hasMain && credentialWrite) {
      assert.ok(
        state.guardRuns.some((run) => run.status === "in_progress"),
        "Credential mutation happened without holding the shared production lease",
      );
    }
    if (args[0] === "--version" && command.endsWith("/cf"))
      return { code: 0, stdout: "1.0.0-rc.7\n", stderr: "" };
    if (command === "terraform") return json({ terraform_version: "1.17.3" });
    if (command === "git") {
      if (args[0] === "--version") return { code: 0, stdout: "git version test", stderr: "" };
      if (args.join(" ") === "rev-parse --show-toplevel")
        return { code: 0, stdout: options.cwd, stderr: "" };
      if (args.join(" ") === "rev-parse --verify HEAD")
        return state.hasCommit ? json({}) : { code: 1, stdout: "", stderr: "" };
      if (args[0] === "commit") state.hasCommit = true;
      if (args.join(" ") === "status --porcelain")
        return { code: 0, stdout: state.dirty ? " M src/index.ts\n" : "", stderr: "" };
      if (args.join(" ") === "branch --show-current")
        return { code: 0, stdout: "main\n", stderr: "" };
      if (args.join(" ") === "remote get-url origin") return { code: 1, stdout: "", stderr: "" };
      if (args.join(" ") === "rev-parse HEAD")
        return { code: 0, stdout: "a".repeat(40), stderr: "" };
      if (args[0] === "push") state.hasMain = true;
      return json({});
    }
    if (command.endsWith("/cf")) {
      if (args.join(" ") === "accounts tokens permission-groups list")
        return json({ result: permissions });
      if (args.slice(0, 3).join(" ") === "accounts tokens list") {
        const page = Number(args[args.indexOf("--page") + 1]);
        return json({
          result: state.tokens.slice((page - 1) * 20, page * 20),
          result_info: { total_pages: Math.ceil(state.tokens.length / 20) },
        });
      }
      if (args.slice(0, 3).join(" ") === "accounts tokens create") {
        const body = JSON.parse(args.at(-1));
        const token = { id: `token-${++state.createdTokens}`, name: body.name, status: "active" };
        state.tokens.push(token);
        if (state.expireAfterIssue)
          state.guardRuns.forEach((run) => {
            run.status = "completed";
            run.conclusion = "failure";
          });
        if (state.rerunAfterIssue)
          state.guardRuns
            .filter((run) => run.status === "in_progress")
            .forEach((run) => {
              run.run_attempt++;
            });
        if (state.clockAfterIssue !== undefined) state.leaseTime = state.clockAfterIssue;
        if (state.mainAfterIssue) state.hasMain = true;
        return json({ ...token, value: `secret-value-${token.id}` });
      }
      if (args.slice(0, 3).join(" ") === "accounts tokens delete") {
        state.tokens = state.tokens.filter((token) => token.id !== args[3]);
        return json({ id: args[3] });
      }
      if (args.slice(0, 3).join(" ") === "r2 buckets get")
        return (args[3].includes("-staging-") ? state.stagingBucket : state.bucket)
          ? json(args[3].includes("-staging-") ? state.stagingBucket : state.bucket)
          : missing();
      if (args.slice(0, 3).join(" ") === "r2 buckets create") {
        const property = args[4].includes("-staging-") ? "stagingBucket" : "bucket";
        state[property] = { name: args[4], storage_class: "Standard" };
        return json(state[property]);
      }
    }
    if (command === "gh") {
      if (args.slice(0, 2).join(" ") === "run list") {
        if (state.runListFailures > 0) {
          state.runListFailures--;
          return { code: 1, stdout: "", stderr: "HTTP 404 Not Found" };
        }
        return json([
          {
            databaseId: 123,
            status: "completed",
            conclusion: "success",
            url: "https://github.com/tester/test-worker/actions/runs/123",
            headSha: "a".repeat(40),
          },
        ]);
      }
      if (args[0] === "run") return json({});
      if (args.join(" ") === "api user")
        return json({
          login: "tester",
          ...(state.omitPlan ? {} : { plan: { name: state.plan ?? "pro" } }),
        });
      if (args[0] === "repo") {
        if (args[1] === "create")
          state.repo = {
            description: args.at(-1),
            private: !args.includes("--public"),
            topics: [],
            homepage: "",
          };
        if (args[1] === "edit") {
          if (args.includes("--description") && state.descriptionFailure)
            return { code: 1, stdout: "", stderr: "HTTP 403 Forbidden" };
          if (args.includes("--homepage") && state.homepageFailure)
            return { code: 1, stdout: "", stderr: "HTTP 403 Forbidden" };
          const next = { ...state.repo };
          const description = args.indexOf("--description");
          if (description >= 0) next.description = args[description + 1];
          const homepage = args.indexOf("--homepage");
          if (homepage >= 0) next.homepage = args[homepage + 1];
          const added = args.indexOf("--add-topic");
          if (added >= 0) next.topics = [...new Set([...(next.topics ?? []), args[added + 1]])];
          const removed = args.indexOf("--remove-topic");
          if (removed >= 0)
            next.topics = (next.topics ?? []).filter((topic) => topic !== args[removed + 1]);
          state.repo = next;
        }
        return json({});
      }
      if (args[0] === "secret") {
        if (state.secretFailure) return { code: 1, stdout: "", stderr: "HTTP 403 Forbidden" };
        state.secrets[args[2]] = options.input;
        return json({});
      }
      if (args[0] === "variable") {
        state.variables[args[2]] = args[args.indexOf("--body") + 1];
        return json({});
      }
      if (args[0] === "api" && args[1] === "--method") {
        const endpoint = args[3];
        if (endpoint.endsWith("/setup-guard.yml/dispatches")) {
          const body = JSON.parse(options.input);
          state.guardRuns.push({
            id: 700 + state.guardRuns.length,
            display_title: `cf-stack setup ${body.inputs.lease_id}`,
            path: ".github/workflows/setup-guard.yml",
            event: "workflow_dispatch",
            head_branch: "main",
            head_sha: state.dispatchedSha ?? state.mainSha ?? "a".repeat(40),
            status: state.guardQueued ? "queued" : "in_progress",
            run_attempt: 1,
          });
          return { code: 0, stdout: "", stderr: "" };
        }
        if (/\/actions\/runs\/\d+\/cancel$/.test(endpoint)) {
          if (state.rejectGuardCancel) return { code: 1, stdout: "", stderr: "HTTP 403" };
          const id = Number(endpoint.split("/").at(-2));
          const run = state.guardRuns.find((run) => run.id === id);
          assert.ok(run, "Only an owned guard may be cancelled");
          run.status = "completed";
          run.conclusion = "cancelled";
          return { code: 0, stdout: "", stderr: "" };
        }
        if (endpoint.endsWith("/deployment-branch-policies")) {
          (endpoint.includes("/staging/") ? state.stagingPolicies : state.policies).push(
            JSON.parse(options.input),
          );
          return json({});
        }
        const key = endpoint.endsWith("/staging") ? "stagingEnvironment" : "environment";
        state[key] = JSON.parse(options.input);
        return json(state[key]);
      }
      const endpoint = args[1].split("?")[0];
      if (endpoint.endsWith("/git/ref/heads/main"))
        return state.hasMain && !state.hideMain
          ? json({ object: { sha: state.mainSha ?? "a".repeat(40) } })
          : missing();
      if (endpoint.endsWith("/branches"))
        return state.denyBranches
          ? { code: 1, stdout: "", stderr: "HTTP 403" }
          : json(state.hasMain ? [{ name: "main" }] : []);
      if (endpoint.includes("/contents/")) {
        const path = endpoint.split("/contents/")[1];
        if (state.missingGuard === path) return missing();
        const content =
          state.contractEdits?.[path] ?? (await readFile(join(options.cwd, path), "utf8"));
        return json({
          type: "file",
          encoding: "base64",
          content: Buffer.from(content).toString("base64"),
        });
      }
      if (endpoint.endsWith("/actions/workflows/setup-guard.yml/runs")) {
        observeGuards();
        return json({ workflow_runs: state.guardRuns });
      }
      if (/\/actions\/runs\/\d+\/jobs$/.test(endpoint)) {
        return json({
          jobs: [
            {
              name: "Hold production lease",
              status: "in_progress",
              steps: [
                { name: "Validate lease request", status: "completed", conclusion: "success" },
                {
                  name: "Hold production lease",
                  status: "in_progress",
                  started_at: new Date().toISOString(),
                },
              ],
            },
          ],
        });
      }
      if (/\/actions\/runs\/\d+$/.test(endpoint)) {
        observeGuards();
        return json(state.guardRuns.find((run) => run.id === Number(endpoint.split("/").at(-1))));
      }
      if (endpoint.endsWith("/actions/runs"))
        return json({
          total_count: state.bootstrapBusy ? 1 : 0,
          workflow_runs: state.bootstrapBusy ? [{ id: 123, status: "in_progress" }] : [],
        });
      if (endpoint.endsWith("/secrets"))
        return json({ secrets: Object.keys(state.secrets).map((name) => ({ name })) });
      if (endpoint.endsWith("/deployment-branch-policies"))
        return json({
          branch_policies: endpoint.includes("/staging/") ? state.stagingPolicies : state.policies,
        });
      if (endpoint.endsWith("/environments/production"))
        return state.environment ? json(state.environment) : missing();
      if (endpoint.endsWith("/environments/staging"))
        return state.stagingEnvironment ? json(state.stagingEnvironment) : missing();
      if (endpoint.includes("/actions/variables/")) {
        const value = state.variables[endpoint.split("/").at(-1)];
        return value === undefined ? missing() : json({ value });
      }
      if (endpoint.startsWith("repos/")) return state.repo ? json(state.repo) : missing();
    }
    throw new Error(`Unhandled mocked call: ${command} ${args.join(" ")}`);
  };
  return {
    state,
    run: exec,
    verifyR2: async () => {},
    delay: async () => {},
    leaseClock: () => state.leaseTime ?? 0,
    fetch: async (url) => {
      if (url.endsWith("/health"))
        return Response.json({
          ok: true,
          projectId: state.healthProjectId,
          revision: "a".repeat(40),
        });
      if (url.endsWith("/subdomain"))
        return Response.json({ result: { subdomain: "test-subdomain" } });
      return state.workerExists
        ? Response.json({
            result: {
              bindings: state.workerProjectId
                ? [{ name: "CF_STACK_PROJECT_ID", text: state.workerProjectId }]
                : [],
            },
          })
        : new Response("", { status: 404 });
    },
  };
}
const options = (root) => ({
  directory: root,
  account: "a".repeat(32),
  repo: "tester/test-worker",
  yes: true,
});

test("setup preview is entirely offline and has no journal side effect", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const result = await setupProject({ ...options(root), dryRun: true }, fake);
  assert.equal(result.remoteChanges, false);
  assert.deepEqual(fake.state.calls, []);
  assert.equal((await readdir(root)).includes(".cf-stack"), false);
});
test("setup --staging reuses the owned repository and initializes only staging credentials", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const staging = { directory: root, account: "b".repeat(32), staging: true };
  await assert.rejects(
    setupProject({ ...staging, dryRun: true }, fake),
    /Complete production setup/,
  );
  await setupProject(options(root), fake);
  const journal = join(root, ".cf-stack/setup.json");
  const production = await readFile(journal, "utf8");
  fake.state.hasMain = true;
  fake.state.calls = [];
  const plan = await setupProject({ ...staging, dryRun: true }, fake);
  assert.equal(plan.repo, options(root).repo);
  assert.equal(plan.staging.productionAccount, options(root).account);
  assert.deepEqual(fake.state.calls, []);
  await assert.rejects(setupProject(staging, fake), { code: "CONFIRMATION_REQUIRED" });
  const result = await setupProject({ ...staging, yes: true }, fake);
  assert.equal(result.environment, "staging");
  assert.equal(result.account, staging.account);
  assert.equal(result.worker, plan.staging.worker);
  assert.equal(fake.state.variables.CF_STACK_STAGING_ENABLED, "true");
  assert.equal(fake.state.variables.CF_STACK_STAGING_WORKER, result.worker);
  assert.equal(fake.state.variables.CLOUDFLARE_PRODUCTION_ACCOUNT_ID, options(root).account);
  assert.equal(fake.state.variables.CF_STACK_STAGING_SHARED_ACCOUNT, "false");
  const writes = fake.state.calls.filter(({ args }) => args[0] === "secret");
  assert.equal(writes.length, 3);
  assert.ok(writes.every(({ args }) => args.includes("staging") && args[2].startsWith("STAGING_")));
  assert.equal(await readFile(journal, "utf8"), production);
  assert.doesNotMatch(
    await readFile(join(root, ".cf-stack/staging-setup.json"), "utf8"),
    /secret-value/,
  );
  fake.state.calls = [];
  await setupProject({ ...staging, yes: true }, fake);
  assert.ok(!fake.state.calls.some(({ args }) => args[0] === "secret" || args[0] === "variable"));
  await addResource({ directory: root, type: "d1", binding: "DB" });
  await assert.rejects(setupProject({ ...staging, yes: true }, fake), { code: "STAGING_ENABLED" });
});
test("shared-account staging uses its own Worker, bucket, and credentials", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const production = await setupProject(options(root), fake);
  const staging = { ...options(root), staging: true };
  const preview = await setupProject({ ...staging, dryRun: true }, fake);
  assert.equal(preview.staging.sharedAccount, true);
  assert.notEqual(preview.bucket, production.stateBucket);
  assert.match(preview.staging.worker, /^test-worker-staging-/);
  assert.ok(preview.warnings.some((warning) => warning.includes("account-scoped")));
  const result = await setupProject(staging, fake);
  assert.equal(result.account, production.account);
  assert.equal(result.stateBucket, preview.bucket);
  assert.equal(fake.state.variables.CF_STACK_STAGING_SHARED_ACCOUNT, "true");
});
test("setup uses CF_STACK_BOOTSTRAP_TOKEN for cf calls and never persists it", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const seen = [];
  const run = (command, args, options = {}) => {
    if (command.endsWith("/cf") && args[0] !== "--version")
      seen.push(options.env?.CLOUDFLARE_API_TOKEN);
    return fake.run(command, args, options);
  };
  await setupProject(options(root), { ...fake, run, bootstrapToken: "bootstrap-secret" });
  assert.ok(seen.length > 0);
  assert.equal(
    seen.every((token) => token === "bootstrap-secret"),
    true,
  );
  const journal = await readFile(join(root, ".cf-stack/setup.json"), "utf8");
  assert.doesNotMatch(journal, /bootstrap-secret/);
  assert.equal(JSON.parse(journal).auth.method, "bootstrap-token");
});
test("preflight maps account-token 403 to actionable credential guidance", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const deny = async (command, args, options = {}) => {
    if (command.endsWith("/cf") && args.join(" ") === "accounts tokens permission-groups list") {
      return { code: 1, stdout: "", stderr: "403 Forbidden [9109] Unauthorized" };
    }
    return fake.run(command, args, options);
  };
  await assert.rejects(setupProject(options(root), { ...fake, run: deny }), (error) => {
    assert.equal(error.code, "TOKEN_PROVISIONING_REQUIRED");
    assert.match(error.message, /CF_STACK_BOOTSTRAP_TOKEN/);
    return true;
  });
  await assert.rejects(
    setupProject(options(root), { ...fake, run: deny, bootstrapToken: "bootstrap-secret" }),
    (error) => {
      assert.equal(error.code, "BOOTSTRAP_TOKEN_INSUFFICIENT");
      assert.doesNotMatch(JSON.stringify(error), /bootstrap-secret/);
      return true;
    },
  );
});
test("setup sends secrets through stdin, saves no values, and reruns without duplicates", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const result = await setupProject(options(root), fake);
  assert.equal(result.deployed, false);
  assert.equal(fake.state.createdTokens, 2);
  assert.equal(fake.state.tokens.length, 2);
  const journal = await readFile(join(root, ".cf-stack/setup.json"), "utf8");
  assert.doesNotMatch(journal, /secret-value/);
  assert.equal(
    fake.state.calls
      .filter((call) => call.command === "gh" && call.args[0] === "secret")
      .every((call) => call.input && !JSON.stringify(call.args).includes("secret-value")),
    true,
  );
  await setupProject(options(root), fake);
  assert.equal(fake.state.createdTokens, 2);
});
test("failed credential delivery preserves progress and revokes orphan on resume", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  let fail = true;
  fake.verifyR2 = async () => {
    if (fail) throw new Error("sensitive failure detail");
  };
  await assert.rejects(setupProject(options(root), fake), (error) => {
    assert.equal(error.code, "SETUP_FAILED");
    assert.equal(error.details.completedSteps.includes("stateBucket"), true);
    assert.doesNotMatch(error.message, /sensitive/);
    return true;
  });
  assert.equal(fake.state.tokens.length, 1);
  fail = false;
  await setupProject(options(root), fake);
  assert.equal(fake.state.createdTokens, 3);
  assert.equal(fake.state.tokens.length, 2);
});
test("adding a new service rotates only the deployment token and retains state credentials", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  // A user may have deployed by pushing manually, not through setup --deploy.
  fake.state.workerExists = true;
  fake.state.workerProjectId = JSON.parse(
    await readFile(join(root, "resources.json"), "utf8"),
  ).project.id;
  const stateId = fake.state.secrets.R2_ACCESS_KEY_ID;
  await addResource({ directory: root, type: "d1", binding: "DB" });
  await setupProject(options(root), fake);
  assert.equal(fake.state.createdTokens, 3);
  assert.equal(fake.state.tokens.length, 2);
  assert.equal(fake.state.secrets.R2_ACCESS_KEY_ID, stateId);
});
test("credential rotation on an existing main holds and then releases production concurrency", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  fake.state.hasMain = true;
  fake.state.requireGuard = true;
  await addResource({ directory: root, type: "d1", binding: "DB" });
  await setupProject(options(root), fake);
  assert.equal(fake.state.createdTokens, 3);
  assert.equal(fake.state.guardRuns.length, 1);
  assert.equal(fake.state.guardRuns[0].status, "completed");
  const journal = JSON.parse(await readFile(join(root, ".cf-stack/setup.json"), "utf8"));
  assert.equal(journal.productionLease.state, "released");
  assert.doesNotMatch(JSON.stringify(journal), /secret-value/);
});
test("legacy projects missing the shared guard cannot rotate tokens or rewrite secrets", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  fake.state.hasMain = true;
  fake.state.missingGuard = ".github/workflows/setup-guard.yml";
  await addResource({ directory: root, type: "d1", binding: "DB" });
  const before = { tokens: fake.state.createdTokens, secrets: { ...fake.state.secrets } };
  await assert.rejects(setupProject(options(root), fake), { code: "PRODUCTION_GUARD_REQUIRED" });
  assert.equal(fake.state.createdTokens, before.tokens);
  assert.deepEqual(fake.state.secrets, before.secrets);
});
test("losing the production guard after issuing a token retains the old delivered token", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  const previousToken = fake.state.tokens.find((token) => token.name.includes(":deploy:")).id;
  const previousSecret = fake.state.secrets.CLOUDFLARE_API_TOKEN;
  fake.state.hasMain = true;
  fake.state.expireAfterIssue = true;
  await addResource({ directory: root, type: "d1", binding: "DB" });
  await assert.rejects(setupProject(options(root), fake), { code: "PRODUCTION_GUARD_LOST" });
  assert.ok(fake.state.tokens.some((token) => token.id === previousToken));
  assert.equal(fake.state.secrets.CLOUDFLARE_API_TOKEN, previousSecret);
});
test("setup waits for its queued guard and cancels only that guard, never an active deployment", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  fake.state.hasMain = true;
  fake.state.requireGuard = true;
  fake.state.guardQueued = true;
  fake.state.startGuardAfterReads = 3;
  await addResource({ directory: root, type: "d1", binding: "DB" });
  await setupProject(options(root), fake);
  assert.ok(fake.state.guardReads >= 3);
  const cancels = fake.state.calls.filter(
    (call) => call.args[0] === "api" && call.args.at(-1)?.endsWith("/cancel"),
  );
  assert.equal(cancels.length, 1);
  assert.match(cancels[0].args.at(-1), /\/700\/cancel$/);
});
test("a queued guard that times out causes no credential mutation", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  fake.state.hasMain = true;
  fake.state.guardQueued = true;
  await addResource({ directory: root, type: "d1", binding: "DB" });
  const before = { tokens: fake.state.createdTokens, secrets: { ...fake.state.secrets } };
  await assert.rejects(setupProject(options(root), fake), { code: "PRODUCTION_GUARD_TIMEOUT" });
  assert.equal(fake.state.createdTokens, before.tokens);
  assert.deepEqual(fake.state.secrets, before.secrets);
  assert.equal(fake.state.guardRuns[0].status, "completed");
});
test("release failure blocks commit/push; a confirmed dead local owner can recover its guard", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  fake.state.hasMain = true;
  fake.state.rejectGuardCancel = true;
  await assert.rejects(setupProject({ ...options(root), deploy: true }, fake), {
    code: "PRODUCTION_GUARD_RELEASE_FAILED",
  });
  assert.equal(
    fake.state.calls.some(
      (call) => call.command === "git" && ["add", "commit", "push"].includes(call.args[0]),
    ),
    false,
  );
  const path = join(root, ".cf-stack/setup.json");
  const journal = JSON.parse(await readFile(path, "utf8"));
  journal.productionLease.owner.pid = 2147483647;
  await atomicJson(path, journal);
  fake.state.rejectGuardCancel = false;
  await setupProject(options(root), fake);
  assert.equal(fake.state.createdTokens, 2);
  assert.equal(fake.state.guardRuns.length, 2);
  assert.ok(fake.state.guardRuns.every((run) => run.status === "completed"));
});
test("a foreign active setup owner is never cancelled or taken over", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  fake.state.hasMain = true;
  fake.state.rejectGuardCancel = true;
  await assert.rejects(setupProject(options(root), fake), {
    code: "PRODUCTION_GUARD_RELEASE_FAILED",
  });
  const path = join(root, ".cf-stack/setup.json");
  const journal = JSON.parse(await readFile(path, "utf8"));
  journal.productionLease.owner.host = "another-machine";
  await atomicJson(path, journal);
  fake.state.rejectGuardCancel = false;
  const before = fake.state.calls.length;
  await assert.rejects(setupProject(options(root), fake), { code: "PRODUCTION_GUARD_ACTIVE" });
  assert.equal(
    fake.state.calls.slice(before).some((call) => call.args.at(-1)?.endsWith("/cancel")),
    false,
  );
  assert.equal(fake.state.guardRuns.length, 1);
});
test("lease expiry budget and rerun attempts stop before secret replacement or old-token revocation", async (t) => {
  for (const scenario of ["clock", "rerun"]) {
    const root = await fixture(t);
    const fake = cloud();
    await setupProject(options(root), fake);
    const previousToken = fake.state.tokens.find((token) => token.name.includes(":deploy:")).id;
    const previousSecret = fake.state.secrets.CLOUDFLARE_API_TOKEN;
    fake.state.hasMain = true;
    if (scenario === "clock") fake.state.clockAfterIssue = 14 * 60_000;
    else fake.state.rerunAfterIssue = true;
    await addResource({ directory: root, type: "d1", binding: "DB" });
    await assert.rejects(setupProject(options(root), fake), {
      code: scenario === "clock" ? "PRODUCTION_GUARD_EXPIRING" : "PRODUCTION_GUARD_LOST",
    });
    assert.equal(fake.state.secrets.CLOUDFLARE_API_TOKEN, previousSecret);
    assert.ok(fake.state.tokens.some((token) => token.id === previousToken));
  }
});
test("a changed dispatch SHA blocks credential work but still cleans up its own nonce", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  fake.state.hasMain = true;
  fake.state.dispatchedSha = "b".repeat(40);
  const before = fake.state.createdTokens;
  await assert.rejects(setupProject(options(root), fake), {
    code: "PRODUCTION_GUARD_IDENTITY_MISMATCH",
  });
  assert.equal(fake.state.createdTokens, before);
  assert.equal(fake.state.guardRuns[0].status, "completed");
});
test("bootstrap refuses active old runs and stops if main appears during credential provisioning", async (t) => {
  for (const scenario of ["busy", "main"]) {
    const root = await fixture(t);
    const fake = cloud();
    if (scenario === "busy") fake.state.bootstrapBusy = true;
    else fake.state.mainAfterIssue = true;
    await assert.rejects(setupProject(options(root), fake), {
      code: scenario === "busy" ? "PRODUCTION_GUARD_ACTIVE" : "PRODUCTION_GUARD_REQUIRED",
    });
    assert.deepEqual(fake.state.secrets, {});
    assert.equal(fake.state.createdTokens, scenario === "busy" ? 0 : 1);
  }
});
test("a masked main-ref 404 cannot bypass the guard without verified empty-repo Contents access", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  fake.state.hasMain = true;
  fake.state.hideMain = true;
  fake.state.denyBranches = true;
  await addResource({ directory: root, type: "d1", binding: "DB" });
  await assert.rejects(setupProject(options(root), fake), { code: "PRODUCTION_GUARD_UNAVAILABLE" });
  assert.equal(fake.state.createdTokens, 2);
  assert.equal(fake.state.guardRuns.length, 0);
});
test("changed guard permissions, script, or deployment concurrency fail closed", async (t) => {
  for (const scenario of ["permissions", "script", "concurrency"]) {
    const root = await fixture(t);
    const fake = cloud();
    await setupProject(options(root), fake);
    fake.state.hasMain = true;
    const guardPath = ".github/workflows/setup-guard.yml";
    const deployPath = ".github/workflows/deploy.yml";
    fake.state.contractEdits =
      scenario === "permissions"
        ? {
            [guardPath]: (await readFile(join(root, guardPath), "utf8")).replace(
              "contents: read",
              "contents: write",
            ),
          }
        : scenario === "script"
          ? { "scripts/setup-guard.mjs": "console.log('not holding any lock');" }
          : {
              [deployPath]: (await readFile(join(root, deployPath), "utf8")).replace(
                "group: production",
                "group: something-else",
              ),
            };
    await assert.rejects(setupProject(options(root), fake), { code: "PRODUCTION_GUARD_REQUIRED" });
    assert.equal(fake.state.guardRuns.length, 0);
    assert.equal(fake.state.createdTokens, 2);
  }
});
test("missing environment secrets are regenerated instead of silently skipped", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  await setupProject(options(root), fake);
  delete fake.state.secrets.R2_SECRET_ACCESS_KEY;
  await setupProject(options(root), fake);
  assert.equal(fake.state.createdTokens, 3);
  assert.equal(fake.state.tokens.length, 2);
  assert.ok(fake.state.secrets.R2_SECRET_ACCESS_KEY);
});
test("token discovery paginates instead of treating older owned tokens as missing", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  fake.state.tokens = Array.from({ length: 25 }, (_, index) => ({
    id: `foreign-${index}`,
    name: "foreign",
    status: "active",
  }));
  await setupProject(options(root), fake);
  await setupProject(options(root), fake);
  assert.equal(fake.state.createdTokens, 2);
  assert.equal(fake.state.tokens.length, 27);
});
test("partial setup never overwrites an unrelated deployment secret", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  fake.verifyR2 = async () => {
    throw new Error("probe stopped");
  };
  await assert.rejects(setupProject(options(root), fake));
  fake.state.secrets.CLOUDFLARE_API_TOKEN = "foreign-owned-secret";
  await assert.rejects(setupProject(options(root), fake), { code: "SECRET_CONFLICT" });
  assert.equal(fake.state.secrets.CLOUDFLARE_API_TOKEN, "foreign-owned-secret");
});
test("foreign repositories fail before cloud allocation; missing GitHub plan is not treated as unsupported", async (t) => {
  const foreignRoot = await fixture(t);
  const foreign = cloud();
  foreign.state.repo = { description: "someone else", private: true };
  await assert.rejects(setupProject(options(foreignRoot), foreign), { code: "RESOURCE_EXISTS" });
  assert.equal(foreign.state.bucket, null);
  assert.equal(foreign.state.createdTokens, 0);

  const freeRoot = await fixture(t);
  const free = cloud();
  free.state.plan = "free";
  free.state.healthProjectId = JSON.parse(
    await readFile(join(freeRoot, "resources.json"), "utf8"),
  ).project.id;
  const result = await setupProject({ ...options(freeRoot), deploy: true }, free);
  assert.equal(result.deployed, true);

  const noPlanRoot = await fixture(t);
  const noPlan = cloud();
  noPlan.state.omitPlan = true;
  await setupProject(options(noPlanRoot), noPlan);
  assert.equal(noPlan.state.createdTokens, 2);
});
test("existing Worker is not overwritten and setup targets cannot be changed", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  fake.state.workerExists = true;
  await assert.rejects(setupProject(options(root), fake), { code: "RESOURCE_EXISTS" });
  assert.equal(fake.state.secrets.CLOUDFLARE_API_TOKEN, undefined);
  await assert.rejects(setupProject({ ...options(root), account: "b".repeat(32) }, fake), {
    code: "SETUP_TARGET_CHANGED",
  });
});
test("explicit first deployment waits for the exact workflow revision and verifies health", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  fake.state.healthProjectId = JSON.parse(
    await readFile(join(root, "resources.json"), "utf8"),
  ).project.id;
  const result = await setupProject({ ...options(root), deploy: true }, fake);
  assert.equal(result.deployed, true);
  assert.equal(result.deployment.runId, 123);
  assert.ok(fake.state.calls.some((call) => call.command === "git" && call.args[0] === "push"));
  assert.ok(
    fake.state.calls.some(
      (call) =>
        call.command === "gh" && call.args[1] === "watch" && call.args.includes("--exit-status"),
    ),
  );
});
test("deployment tolerates a just-pushed workflow briefly returning 404", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  fake.state.healthProjectId = JSON.parse(
    await readFile(join(root, "resources.json"), "utf8"),
  ).project.id;
  fake.state.runListFailures = 2;
  const result = await setupProject({ ...options(root), deploy: true }, fake);
  assert.equal(result.deployed, true);
  assert.equal(fake.state.runListFailures, 0);
});
test("successful deployment records the URL as the repository website and keeps the description marker", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const project = JSON.parse(await readFile(join(root, "resources.json"), "utf8")).project;
  fake.state.healthProjectId = project.id;
  await setupProject({ ...options(root), deploy: true }, fake);
  const url = "https://test-worker.test-subdomain.workers.dev";
  const marker = `cf-stack-${project.id}`;
  assert.equal(fake.state.repo.description, marker);
  assert.equal(fake.state.repo.homepage, url);
  await setupProject({ ...options(root), deploy: true }, fake);
  assert.equal(fake.state.repo.description, marker);
  assert.equal(fake.state.repo.homepage, url);
});
test("new repositories receive the ownership description before deployment", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const project = JSON.parse(await readFile(join(root, "resources.json"), "utf8")).project;
  await setupProject(options(root), fake);
  assert.equal(fake.state.repo.description, `cf-stack-${project.id}`);
  assert.equal(fake.state.repo.homepage, "");
});
test("legacy colon description is normalized to the current marker", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const project = JSON.parse(await readFile(join(root, "resources.json"), "utf8")).project;
  fake.state.healthProjectId = project.id;
  fake.state.repo = {
    description: `cf-stack:${project.id}`,
    private: true,
    topics: [],
    homepage: "",
  };
  await setupProject({ ...options(root), deploy: true }, fake);
  assert.equal(fake.state.repo.description, `cf-stack-${project.id}`);
  assert.equal(fake.state.repo.homepage, "https://test-worker.test-subdomain.workers.dev");
});
test("topic ownership migrates back to the description and removes the topic", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const project = JSON.parse(await readFile(join(root, "resources.json"), "utf8")).project;
  fake.state.healthProjectId = project.id;
  fake.state.repo = {
    description: "custom text",
    private: true,
    topics: [`cf-stack-${project.id}`],
    homepage: "",
  };
  await setupProject({ ...options(root), deploy: true }, fake);
  assert.equal(fake.state.repo.description, `cf-stack-${project.id}`);
  assert.deepEqual(fake.state.repo.topics, []);
  assert.equal(fake.state.repo.homepage, "https://test-worker.test-subdomain.workers.dev");
});
test("website update failure retains the deployment and is retryable", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  fake.state.healthProjectId = JSON.parse(
    await readFile(join(root, "resources.json"), "utf8"),
  ).project.id;
  fake.state.homepageFailure = true;
  await assert.rejects(setupProject({ ...options(root), deploy: true }, fake), {
    code: "HOMEPAGE_UPDATE_FAILED",
    retryable: true,
  });
  assert.equal(fake.state.secrets.CLOUDFLARE_API_TOKEN !== undefined, true);
});
test("ownership description migration failure stops before cloud allocation", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  const project = JSON.parse(await readFile(join(root, "resources.json"), "utf8")).project;
  fake.state.repo = {
    description: `cf-stack:${project.id}`,
    private: true,
    topics: [],
    homepage: "",
  };
  fake.state.descriptionFailure = true;
  await assert.rejects(setupProject(options(root), fake), { code: "GITHUB_ACCESS_FAILED" });
  assert.equal(fake.state.bucket, null);
  assert.equal(fake.state.createdTokens, 0);
});
test("environment secret denial maps to an actionable environment error", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  fake.state.secretFailure = true;
  await assert.rejects(setupProject(options(root), fake), { code: "ENVIRONMENT_UNAVAILABLE" });
});
test("existing dirty repository is never auto-committed or pushed", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  fake.state.hasCommit = true;
  fake.state.dirty = true;
  await assert.rejects(setupProject({ ...options(root), deploy: true }, fake), {
    code: "DIRTY_WORKTREE",
  });
  assert.equal(
    fake.state.calls.some(
      (call) => call.command === "git" && ["add", "commit", "push"].includes(call.args[0]),
    ),
    false,
  );
});
test("workflow success without matching health identity is not reported as deployment success", async (t) => {
  const root = await fixture(t);
  const fake = cloud();
  fake.state.healthProjectId = "wrong-project";
  await assert.rejects(setupProject({ ...options(root), deploy: true }, fake), {
    code: "SMOKE_TEST_FAILED",
  });
});
test("permission resolver prefers selectable groups and accepts non-selectable baseline groups", () => {
  assert.deepEqual(deploymentPermissions(createManifest("test-worker")), [
    "Workers Scripts Write",
    "Account Settings Read",
  ]);
  assert.deepEqual(
    resolvePermissions(
      [
        { name: "Workers Scripts Write", id: "selectable", is_selectable: true },
        { name: "Account Settings Read", id: "baseline", is_selectable: false },
      ],
      ["Workers Scripts Write", "Account Settings Read"],
    ),
    [{ id: "selectable" }, { id: "baseline" }],
  );
  assert.deepEqual(
    resolvePermissions(
      [
        { name: "D1 Write", id: "preferred", is_selectable: true },
        { name: "D1 Write", id: "legacy", is_selectable: false },
      ],
      ["D1 Write"],
    ),
    [{ id: "preferred" }],
  );
  assert.throws(
    () => resolvePermissions([{ name: "D1 Write", is_selectable: true }], ["D1 Write"]),
    { code: "MISSING_PERMISSION" },
  );
});
test("R2 probe verifies conditional writes and only cleans up its unique probe key", async () => {
  const commands = [];
  let stored;
  const client = {
    send: async (command) => {
      commands.push(command);
      if (command.constructor.name === "PutObjectCommand") {
        if (stored)
          throw Object.assign(new Error("precondition"), { $metadata: { httpStatusCode: 412 } });
        stored = command.input.Body;
        return {};
      }
      if (command.constructor.name === "GetObjectCommand")
        return { Body: { transformToString: async () => stored } };
      return {};
    },
  };
  await verifyR2({ account: "a".repeat(32), bucket: "state", client });
  assert.equal(commands.length, 4);
  assert.equal(new Set(commands.map((command) => command.input.Key)).size, 1);
  assert.match(commands[0].input.Key, /^\.cf-stack-probe\//);
  assert.equal(commands.at(-1).constructor.name, "DeleteObjectCommand");
});
test("R2 probe refuses backends without conditional-write enforcement", async () => {
  let stored;
  const client = {
    send: async (command) => {
      if (command.constructor.name === "PutObjectCommand") {
        stored = command.input.Body;
        return {};
      }
      if (command.constructor.name === "GetObjectCommand")
        return { Body: { transformToString: async () => stored } };
      return {};
    },
  };
  await assert.rejects(verifyR2({ account: "a".repeat(32), bucket: "state", client }), {
    code: "R2_LOCK_PROBE_FAILED",
  });
});
