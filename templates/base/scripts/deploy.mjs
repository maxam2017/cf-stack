import { readFile, writeFile, mkdir, unlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { authorizePlan } from "./safety.mjs";
import { sharedStagingResourceName, validateManifest, usesAssets } from "./manifest.mjs";
import {
  isPublicName,
  readIdentity,
  readSealedValues,
  scanBuilt,
  sealedEnvExists,
  credentialFreeEnvironment,
} from "./env.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const env = process.env;
const staging = process.argv.includes("--staging");
const sharedStaging = staging && env.CF_STACK_PRODUCTION_ACCOUNT_ID === env.CLOUDFLARE_ACCOUNT_ID;
const target = staging ? "Staging" : "Production";
const shaPattern = /^[a-f0-9]{40}$/;
const accountPattern = /^[a-f0-9]{32}$/;
const revision = staging ? env.CF_STACK_STAGING_REVISION : env.GITHUB_SHA;
let phase = "Validate deployment configuration";
let url;
let observedRevision;
const writes = {
  "Terraform apply": "Not started",
  "D1 migrations": "Not started",
  "Worker publish": "Not started",
};

function startPhase(name) {
  phase = name;
  console.log(`${target}: ${phase}`);
  if (Object.hasOwn(writes, name)) writes[name] = "Started; may have changed the environment";
}

async function summarize(success) {
  if (!env.GITHUB_STEP_SUMMARY) return;
  const lines = [
    `## ${target} deployment`,
    `- ${success ? "Verified" : `Failed during: ${phase}`}`,
    ...(shaPattern.test(revision ?? "") ? [`- Requested revision: \`${revision}\``] : []),
    ...(url ? [`- [Open Worker](${url})`] : []),
    ...(observedRevision ? [`- Revision observed on \`/health\`: \`${observedRevision}\``] : []),
    ...Object.entries(writes).map(([name, result]) => `- ${name}: ${result}`),
    ...(success
      ? []
      : [
          "- No automatic rollback. Inspect any completed or partial changes before retrying.",
          "- [Deployment troubleshooting](__CF_STACK_DOCS__/troubleshooting.html)",
        ]),
  ];
  await writeFile(env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n", { flag: "a" }).catch(() => {
    console.error("Could not write the deployment summary.");
  });
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} is not valid JSON. Its contents are intentionally withheld.`);
  }
}

function validateTarget() {
  for (const name of [
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_API_TOKEN",
    "TF_STATE_BUCKET",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
  ]) {
    if (!env[name])
      throw new Error(
        `Missing ${name}. See __CF_STACK_DOCS__/${staging ? "staging" : "setup"}.html`,
      );
  }
  if (
    !accountPattern.test(env.CLOUDFLARE_ACCOUNT_ID) ||
    !/^[a-z0-9-]{3,63}$/.test(env.TF_STATE_BUCKET)
  )
    throw new Error("Invalid backend configuration");
  if (staging) {
    if (env.GITHUB_REF !== "refs/heads/main" || env.GITHUB_EVENT_NAME !== "workflow_dispatch")
      throw new Error("Staging requires a manual workflow dispatch from main.");
    if (!shaPattern.test(revision ?? ""))
      throw new Error("Staging requires the full lowercase commit SHA.");
    if (!accountPattern.test(env.CF_STACK_PRODUCTION_ACCOUNT_ID ?? ""))
      throw new Error("Staging requires a valid production Cloudflare account ID.");
    if (sharedStaging !== (env.CF_STACK_STAGING_SHARED_ACCOUNT === "true"))
      throw new Error(
        "Staging account setup does not match the requested account. Run setup --staging.",
      );
  } else if (env.GITHUB_REF !== "refs/heads/main") {
    throw new Error("Production deployment is restricted to main");
  }
}

function validateSharedStagingPlan(plan, manifest) {
  const types = {
    kv: { terraform: "cloudflare_workers_kv_namespace", name: "title" },
    d1: { terraform: "cloudflare_d1_database", name: "name" },
    r2: { terraform: "cloudflare_r2_bucket", name: "name" },
  };
  const planned = plan.planned_values?.root_module?.resources ?? [];
  const managed = new Map();
  const productionNames = new Set(
    Object.values(manifest.resources).map((resource) => resource.name),
  );
  for (const [binding, resource] of Object.entries(manifest.resources)) {
    if (resource.type === "do") continue;
    const type = types[resource.type];
    const address = `${type.terraform}.app[${JSON.stringify(binding)}]`;
    const name = sharedStagingResourceName(manifest.project.id, binding, resource.name);
    const values = planned.find((item) => item.address === address)?.values;
    if (
      productionNames.has(name) ||
      values?.[type.name] !== name ||
      values?.account_id !== env.CLOUDFLARE_ACCOUNT_ID
    ) {
      throw new Error(
        `Shared-account staging plan does not isolate ${binding}; no Terraform apply was started.`,
      );
    }
    managed.set(address, { name, field: type.name });
  }
  for (const change of plan.resource_changes ?? []) {
    const expected = managed.get(change.address);
    const before = change.change.before;
    if (
      change.change.importing ||
      change.previous_address ||
      (expected &&
        before &&
        (before[expected.field] !== expected.name ||
          before.account_id !== env.CLOUDFLARE_ACCOUNT_ID))
    ) {
      throw new Error(
        "Shared-account staging cannot adopt or retarget existing Terraform resources.",
      );
    }
    if (
      !expected &&
      change.change.actions.some((action) => action !== "read" && action !== "no-op")
    ) {
      throw new Error("Shared-account staging cannot apply changes to custom Terraform resources.");
    }
  }
}

async function loadApplicationValues(manifest) {
  const sealed = !staging && (await sealedEnvExists(root));
  if (sealed && env.CF_STACK_WORKER_SECRETS) {
    throw new Error(
      "Both .env.age and WORKER_SECRETS are configured. Keep one source of truth; values are not logged.",
    );
  }
  let secretValues;
  const clientValues = {};
  if (sealed || staging) {
    let appValues;
    if (staging) {
      const values = parseJson(env.CF_STACK_STAGING_APP_VALUES || "{}", "STAGING_APP_VALUES");
      if (
        !values ||
        Array.isArray(values) ||
        typeof values !== "object" ||
        Object.entries(values).some(
          ([key, value]) => !/^[A-Z][A-Z0-9_]*$/.test(key) || typeof value !== "string",
        )
      ) {
        throw new Error(
          "STAGING_APP_VALUES must be a JSON object with uppercase names and string values.",
        );
      }
      appValues = new Map(Object.entries(values));
    } else {
      const identities = await readIdentity();
      if (!identities.length)
        throw new Error(
          "Cannot decrypt .env.age: no age identity. Set the AGE_KEY production secret or restore your local key. __CF_STACK_DOCS__/environment.html",
        );
      try {
        appValues = await readSealedValues(root, identities);
      } catch {
        throw new Error(
          "Cannot decrypt .env.age with the available identity. Values are not logged.",
        );
      }
    }
    const declared = manifest.secrets ?? [];
    const missing = declared.filter((name) => !appValues.has(name));
    const undeclared = [...appValues.keys()].filter(
      (name) => !isPublicName(name) && !declared.includes(name),
    );
    if (missing.length || undeclared.length) {
      throw new Error(
        `${staging ? "STAGING_APP_VALUES" : "Sealed env"} does not match resources.json. Missing: ${missing.join(", ") || "none"}; undeclared: ${undeclared.join(", ") || "none"}. See __CF_STACK_DOCS__/${staging ? "staging" : "environment"}.html`,
      );
    }
    secretValues = Object.fromEntries(declared.map((name) => [name, appValues.get(name)]));
    for (const [name, value] of appValues) if (isPublicName(name)) clientValues[name] = value;
  } else {
    secretValues = parseJson(env.CF_STACK_WORKER_SECRETS || "{}", "WORKER_SECRETS");
    if (!secretValues || Array.isArray(secretValues) || typeof secretValues !== "object")
      throw new Error("WORKER_SECRETS must be a JSON object");
    for (const [key, value] of Object.entries(secretValues)) {
      if (
        !/^[A-Z][A-Z0-9_]*$/.test(key) ||
        key.startsWith("CF_STACK_") ||
        (key === "ASSETS" && usesAssets(manifest.project.template)) ||
        Object.hasOwn(manifest.resources, key) ||
        typeof value !== "string"
      ) {
        throw new Error(
          "Invalid WORKER_SECRETS name, type, or binding conflict. Values are not logged.",
        );
      }
    }
  }
  return { secretValues, clientValues };
}

async function deploy() {
  validateTarget();
  const manifest = validateManifest(
    parseJson(
      await readFile(new URL("../resources.json", import.meta.url), "utf8"),
      "resources.json",
    ),
  );
  if (
    sharedStaging &&
    env.TF_STATE_BUCKET !==
      `${manifest.project.name}-staging-tfstate-${manifest.project.id.slice(0, 8)}`
  )
    throw new Error("Shared-account staging requires its own configured state bucket.");
  const workerName = staging
    ? `${manifest.project.name}-staging-${manifest.project.id.slice(0, 8)}`
    : manifest.project.name;
  startPhase("Load application values");
  const { secretValues, clientValues } = await loadApplicationValues(manifest);
  const buildEnv = {
    ...credentialFreeEnvironment(env),
    TF_IN_AUTOMATION: "true",
    TF_INPUT: "false",
    TF_VAR_cloudflare_account_id: env.CLOUDFLARE_ACCOUNT_ID,
    TF_VAR_cf_stack_shared_staging: String(sharedStaging),
    CF_STACK_DEPLOY: "1",
    CF_STACK_WORKER_NAME: workerName,
    CF_STACK_SECRET_NAMES: Object.keys(secretValues).join(","),
    GITHUB_SHA: revision,
  };
  const cloudflareEnv = { ...buildEnv, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN };
  const terraformEnv = {
    ...cloudflareEnv,
    AWS_ACCESS_KEY_ID: env.AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: env.AWS_SECRET_ACCESS_KEY,
  };
  // Vite reads VITE_* from the process environment at build time; these are public by definition.
  for (const [name, value] of Object.entries(clientValues)) buildEnv[name] = value;
  function run(command, args, transportEnv = buildEnv) {
    const result = spawnSync(command, args, {
      cwd: root,
      env: transportEnv,
      stdio: transportEnv === buildEnv ? "inherit" : ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 600_000,
    });
    if (result.status !== 0)
      throw new Error(
        `${command.split("/").at(-1)} failed; no automatic rollback. See __CF_STACK_DOCS__/troubleshooting.html`,
      );
    return result.stdout;
  }
  const cf = `${root}/node_modules/.bin/cf`;
  const planPath = ".cf-stack/deploy.tfplan";
  const secretsPath = `.cf-stack/worker-secrets-${randomUUID()}.json`;
  startPhase("Initialize Terraform");
  await mkdir(new URL("../.cf-stack/", import.meta.url), { recursive: true, mode: 0o700 });
  try {
    run(
      "terraform",
      [
        "-chdir=terraform",
        "init",
        "-input=false",
        ...(staging ? ["-backend-config=key=staging.tfstate"] : []),
        `-backend-config=bucket=${env.TF_STATE_BUCKET}`,
        `-backend-config=endpoints={s3="https://${env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com"}`,
      ],
      terraformEnv,
    );
    run("terraform", ["-chdir=terraform", "fmt", "-check"]);
    run("terraform", ["-chdir=terraform", "validate"]);
    startPhase("Terraform plan and review");
    run(
      "terraform",
      ["-chdir=terraform", "plan", "-input=false", "-lock-timeout=120s", "-out=../" + planPath],
      terraformEnv,
    );
    const plan = parseJson(
      run("terraform", ["-chdir=terraform", "show", "-json", "../" + planPath], terraformEnv),
      "Terraform plan",
    );
    authorizePlan(plan, manifest, staging ? {} : env);
    if (sharedStaging) validateSharedStagingPlan(plan, manifest);
    startPhase("Terraform apply");
    run("terraform", ["-chdir=terraform", "apply", "-input=false", "../" + planPath], terraformEnv);
    writes["Terraform apply"] = "Completed";
    startPhase("Read Terraform bindings");
    const outputs = parseJson(
      run("terraform", ["-chdir=terraform", "output", "-json"], terraformEnv),
      "Terraform outputs",
    );
    await writeFile(
      new URL("../.cf-stack/bindings.json", import.meta.url),
      JSON.stringify(outputs.cf_stack_bindings?.value ?? {}),
      { mode: 0o600 },
    );
    startPhase("D1 migrations");
    run(process.execPath, ["scripts/migrate.mjs"], cloudflareEnv);
    writes["D1 migrations"] = "Completed";
    startPhase("Build and scan");
    run("npm", ["run", "build"]);
    const leaks = await scanBuilt(root, secretValues);
    if (leaks.length)
      throw new Error(
        `A server-only secret value appears in the build output (${leaks.join(", ")}). Remove it from client code before deploying.`,
      );
    const secretArgs = [];
    if (Object.keys(secretValues).length) {
      await writeFile(new URL("../" + secretsPath, import.meta.url), JSON.stringify(secretValues), {
        mode: 0o600,
        flag: "wx",
      });
      secretArgs.push("--secrets-file", secretsPath);
    }
    const modeArgs = manifest.project.template === "web-app" ? [] : ["--mode", "production"];
    startPhase("Worker publish");
    run(cf, ["deploy", "--prebuilt", ...modeArgs, "--no-provision", ...secretArgs], cloudflareEnv);
    writes["Worker publish"] = "Completed";
    startPhase("Resolve Worker URL");
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/subdomain`,
      {
        headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    const subdomain = parseJson(await response.text(), "Cloudflare subdomain response")?.result
      ?.subdomain;
    if (!response.ok || typeof subdomain !== "string" || !/^[a-z0-9-]+$/.test(subdomain))
      throw new Error("Cannot determine workers.dev URL; verify account subdomain initialization.");
    url = `https://${workerName}.${subdomain}.workers.dev`;
    startPhase("Verify Worker revision");
    let healthy = false;
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        const check = await fetch(`${url}/health`, {
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(8_000),
        });
        const body = await check.json();
        if (
          body?.projectId === manifest.project.id &&
          typeof body.revision === "string" &&
          shaPattern.test(body.revision)
        )
          observedRevision = body.revision;
        healthy =
          check.ok &&
          body.ok === true &&
          body.projectId === manifest.project.id &&
          body.revision === revision;
        if (healthy) break;
      } catch {
        /* DNS / deployment propagation: bounded retries. */
      }
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
    if (!healthy)
      throw new Error(
        "SMOKE_TEST_FAILED: Worker was published, but the expected revision is not healthy. Inspect the deployment; do not recreate data resources.",
      );
    console.log(`Deployment verified: ${url}`);
  } finally {
    await unlink(new URL("../" + secretsPath, import.meta.url)).catch(() => {});
    await unlink(new URL("../" + planPath, import.meta.url)).catch(() => {});
  }
}

try {
  await deploy();
  await summarize(true);
} catch (error) {
  await summarize(false);
  throw error;
}
