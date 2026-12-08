import { spawnSync } from "node:child_process";
import { appendFile, readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { validateManifest } from "./manifest.mjs";

const env = process.env;
const candidate = resolve("candidate");
const trusted = fileURLToPath(new URL("../", import.meta.url));
const account = env.CLOUDFLARE_ACCOUNT_ID;
const revision = env.PR_REVISION;
const marker = "<!-- cf-stack-pr-preview -->";
const sha = /^[a-f0-9]{40}$/;
const number = /^[1-9][0-9]*$/;
const command = process.argv[2];
const repo = `/repos/${env.GITHUB_REPOSITORY}`;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function json(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new Error("Cannot read Preview configuration or Build Output.");
  }
}

const { project } = validateManifest(await json(resolve(trusted, "resources.json")));
const worker = `${project.name}-staging-${project.id.slice(0, 8)}`;
if (command === "prepare") {
  check(sha.test(revision ?? ""), "Invalid PR revision.");
  const manifest = validateManifest(await json(resolve(candidate, "resources.json")));
  check(manifest.project.id === project.id, "The PR changes the project identity.");
  check(
    !Object.keys(manifest.resources).length && !manifest.crons.length && !manifest.secrets?.length,
    "PR Preview currently supports projects without resources, Cron or server secrets. Use staging.",
  );
  await appendFile(env.GITHUB_ENV, `CF_STACK_PREVIEW_WORKER=${worker}\n`);
} else if (command === "validate") {
  check(sha.test(revision ?? ""), "Invalid PR revision.");
  await validateStatelessPreviewOutput();
} else {
  check(
    env.GITHUB_REF === "refs/heads/main" &&
      /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(env.GITHUB_REPOSITORY ?? "") &&
      env.GH_TOKEN,
    "Invalid PR Preview workflow context.",
  );
  if (command === "resolve") await resolveRun();
  else await applyRun();
}

function sameRepository(pull) {
  return pull.head?.repo?.full_name === env.GITHUB_REPOSITORY;
}

function needsCleanup(pull) {
  return (
    sameRepository(pull) &&
    (pull.state === "closed" || (pull.state === "open" && pull.base?.ref !== "main"))
  );
}

function canPublish(pull, head) {
  return (
    sameRepository(pull) &&
    pull.state === "open" &&
    pull.base?.ref === "main" &&
    pull.head.sha === head &&
    pull.labels?.some((label) => label.name === "preview")
  );
}

async function resolveRun() {
  const cleanup = env.CF_STACK_PR_PREVIEW_CLEANUP === "true";
  const notify = (mode, pr, revision) =>
    appendFile(
      env.GITHUB_OUTPUT,
      `mode=${mode}\n${pr ? `pr=${pr}\n` : ""}${revision ? `revision=${revision}\n` : ""}`,
    );
  if (["schedule", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME))
    return notify(cleanup ? "reconcile" : "skip");
  check(env.GITHUB_EVENT_NAME === "workflow_run", "Invalid Preview event.");
  const event = await json(env.GITHUB_EVENT_PATH);
  const run = event.workflow_run;
  if (
    run?.event !== "pull_request" ||
    run.path?.split("@")[0] !== ".github/workflows/preview-build.yml" ||
    run.head_repository?.full_name !== env.GITHUB_REPOSITORY ||
    !sha.test(run.head_sha ?? "") ||
    !number.test(String(run.id))
  )
    return notify("skip");

  // GitHub supplies the association, never the artifact or PR code.
  const candidates = run.pull_requests?.length
    ? run.pull_requests
    : await github(`${repo}/commits/${run.head_sha}/pulls?per_page=100`);
  const references = candidates.filter((pull) => number.test(String(pull.number)));
  if (references.length !== 1) return notify("skip");
  const pr = references[0].number;
  const pull = await github(`${repo}/pulls/${pr}`);
  if (cleanup && needsCleanup(pull)) return notify("cleanup", pr);
  if (
    run.conclusion !== "success" ||
    env.CF_STACK_STAGING_ENABLED !== "true" ||
    env.CF_STACK_PR_PREVIEW_ENABLED !== "true" ||
    !canPublish(pull, run.head_sha)
  )
    return notify("skip");
  const { artifacts } = await github(
    `${repo}/actions/runs/${run.id}/artifacts?name=preview-output`,
  );
  if (!artifacts.some((artifact) => artifact.name === "preview-output" && !artifact.expired))
    return notify("skip");
  return notify("publish", pr, run.head_sha);
}

async function applyRun() {
  const reconcile = command === "reconcile";
  const publish = command === "publish";
  check(
    (reconcile && ["schedule", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME)) ||
      ((publish || command === "cleanup") &&
        env.GITHUB_EVENT_NAME === "workflow_run" &&
        number.test(env.PR_NUMBER ?? "")),
    "Invalid Preview operation.",
  );
  if (publish) check(sha.test(revision ?? ""), "Invalid PR revision.");
  const accountId = /^[a-f0-9]{32}$/;
  check(
    accountId.test(account ?? "") &&
      accountId.test(env.CF_STACK_PRODUCTION_ACCOUNT_ID ?? "") &&
      (account === env.CF_STACK_PRODUCTION_ACCOUNT_ID) ===
        (env.CF_STACK_STAGING_SHARED_ACCOUNT === "true") &&
      env.CF_STACK_PREVIEW_WORKER === worker &&
      env.CLOUDFLARE_API_TOKEN &&
      env.GH_TOKEN,
    "Run setup --staging and deploy the staging Worker before enabling PR Preview.",
  );
  const cloud = `/accounts/${account}/workers`;
  const previews = `${cloud}/workers/${worker}/previews`;
  const { result: settings } = await cloudflare(`${cloud}/scripts/${worker}/settings`, {
    missing: true,
  });
  check(
    settings?.bindings?.some(
      (binding) => binding.name === "CF_STACK_PROJECT_ID" && binding.text === project.id,
    ),
    "Staging Worker ownership could not be verified. Deploy staging first.",
  );
  if (reconcile) return reconcilePreviews(previews);
  const pr = env.PR_NUMBER;
  const pull = await github(`${repo}/pulls/${pr}`);
  if (!publish) return removePreview(previews, pr, pull);
  if (!canPublish(pull, revision)) return;
  await validateStatelessPreviewOutput();
  const preview = `pr-${pr}`;
  const result = spawnSync(
    resolve(trusted, "node_modules/.bin/cf"),
    ["previews", "deploy", "--prebuilt", "--preview-name", preview],
    {
      cwd: candidate,
      env: {
        PATH: env.PATH,
        HOME: env.HOME,
        CI: "true",
        CF_SEND_TELEMETRY: "false",
        CLOUDFLARE_ACCOUNT_ID: account,
        CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN,
      },
      encoding: "utf8",
      timeout: 300_000,
    },
  );
  check(
    result.status === 0,
    "Cloudflare Preview publish failed; check staging and review the build.",
  );
  let url;
  try {
    const output = JSON.parse(result.stdout);
    url = new URL(output.preview_urls[0]);
  } catch {
    throw new Error("Cloudflare did not return a Preview URL.");
  }
  check(
    url.protocol === "https:" &&
      url.hostname.endsWith(".workers.dev") &&
      !url.username &&
      !url.password &&
      !url.port,
    "Unexpected Preview URL.",
  );
  for (let attempt = 0; attempt < 12; attempt++) {
    if (await verifyHealth(url)) {
      const message = `[Open Preview](${url.origin}) · verified commit \`${revision}\``;
      await summary(message);
      await updateComment(`${repo}/issues/${pr}/comments`, message);
      return;
    }
    await delay(5000);
  }
  throw new Error("Preview was published but /health did not verify the candidate revision.");
}

async function reconcilePreviews(previews) {
  const entries = [];
  for (let page = 1; page <= 10; page++) {
    const { result, result_info: info } = await cloudflare(
      `${previews}?order_by=name&order=asc&per_page=100&page=${page}`,
    );
    check(Array.isArray(result), "Cloudflare returned an invalid Preview list.");
    entries.push(...result);
    if (info?.total_pages ? page >= info.total_pages : result.length < 100) break;
    check(page < 10, "Cloudflare Preview list exceeds the reconciliation limit.");
  }
  for (const { name } of entries) {
    const pr = /^pr-([1-9][0-9]*)$/.exec(name)?.[1];
    if (!pr) continue;
    const pull = await github(`${repo}/pulls/${pr}`, { missing: true });
    await removePreview(previews, pr, pull);
  }
}

async function removePreview(previews, pr, pull) {
  if (!needsCleanup(pull)) return;
  await cloudflare(`${previews}/pr-${pr}`, { method: "DELETE", missing: true });
  await updateComment(
    `${repo}/issues/${pr}/comments`,
    "Preview removed (PR closed or retargeted).",
    false,
  );
  await summary(`Preview \`pr-${pr}\` is removed.`);
}

async function validateStatelessPreviewOutput() {
  const output = resolve(candidate, ".cloudflare/output/v1");
  const root = await json(resolve(output, "config.json"));
  const config = await json(resolve(output, "workers/default/worker.config.json"));
  const keys = [
    "name",
    "compatibilityDate",
    "compatibilityFlags",
    "assets",
    "triggers",
    "workersDev",
    "previewUrls",
    "env",
    "manifest",
  ];
  const assets = { notFoundHandling: "none", runWorkerFirst: ["/health", "/api", "/api/*"] };
  const bindings = {
    CF_STACK_PROJECT_ID: { type: "text", value: project.id },
    CF_STACK_REVISION: { type: "text", value: revision },
    ...(config.assets ? { ASSETS: { type: "assets" } } : {}),
  };
  check(
    root?.buildContext?.isPreview === true &&
      !root.settings &&
      isDeepStrictEqual((await readdir(output)).sort(), ["config.json", "workers"]) &&
      isDeepStrictEqual(await readdir(resolve(output, "workers")), ["default"]) &&
      Object.keys(config).every((key) => keys.includes(key)) &&
      config.name === worker &&
      (!config.assets || isDeepStrictEqual(config.assets, assets)) &&
      isDeepStrictEqual(config.triggers ?? [], []) &&
      isDeepStrictEqual(config.env, bindings) &&
      isDeepStrictEqual(config.manifest, { type: "partial", mainModule: "index.js", modules: {} }),
    "Only stateless cf-stack Preview Build Output for this project and revision can be published.",
  );
}

async function verifyHealth(url) {
  try {
    const response = await fetch(new URL("/health", url), {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return false;
    const body = await response.json();
    return body.ok === true && body.projectId === project.id && body.revision === revision;
  } catch {
    return false;
  }
}

async function api(origin, path, token, { method = "GET", body, missing = false } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method,
    redirect: "error",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  if (missing && response.status === 404) return {};
  check(response.ok, `Preview API ${method} failed (HTTP ${response.status}).`);
  if (response.status === 204) return {};
  try {
    return await response.json();
  } catch {
    throw new Error("Preview API returned an invalid response.");
  }
}

function github(path, options) {
  return api("https://api.github.com", path, env.GH_TOKEN, options);
}

async function cloudflare(path, options) {
  const payload = await api(
    "https://api.cloudflare.com/client/v4",
    path,
    env.CLOUDFLARE_API_TOKEN,
    options,
  );
  check(payload.success !== false, "Cloudflare rejected the Preview request.");
  return payload;
}

async function updateComment(path, message, create = true) {
  for (let page = 1; page <= 20; page++) {
    const comments = await github(`${path}?per_page=100&page=${page}`);
    const existing = comments.find(
      (comment) =>
        comment.user?.login === "github-actions[bot]" && comment.body?.startsWith(marker),
    );
    const body = { body: `${marker}\n${message}` };
    if (existing) {
      await github(`/repos/${env.GITHUB_REPOSITORY}/issues/comments/${existing.id}`, {
        method: "PATCH",
        body,
      });
      return;
    }
    if (comments.length < 100) {
      if (create) await github(path, { method: "POST", body });
      return;
    }
  }
  throw new Error("Could not verify ownership of the PR Preview comment within the page limit.");
}

async function summary(message) {
  await appendFile(env.GITHUB_STEP_SUMMARY, `## PR Preview\n\n${message}\n`);
}
