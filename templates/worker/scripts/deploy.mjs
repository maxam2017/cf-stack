import { readFile, writeFile, mkdir, unlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { authorizePlan } from "./safety.mjs";
import { validateManifest, usesAssets } from "./manifest.mjs";
import {
  isPublicName,
  readIdentity,
  readSealedValues,
  scanBuilt,
  sealedEnvExists,
} from "./env.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = validateManifest(
  JSON.parse(await readFile(new URL("../resources.json", import.meta.url), "utf8")),
);
const env = process.env;
for (const name of [
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "TF_STATE_BUCKET",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
]) {
  if (!env[name])
    throw new Error(`Missing ${name}; run cf-stack setup. __CF_STACK_DOCS__/setup.html`);
}
if (
  !/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID) ||
  !/^[a-z0-9-]{3,63}$/.test(env.TF_STATE_BUCKET)
)
  throw new Error("Invalid backend configuration");
if (env.GITHUB_REF !== "refs/heads/main")
  throw new Error("Production deployment is restricted to main");

const sealed = await sealedEnvExists(root);
if (sealed && env.CF_STACK_WORKER_SECRETS) {
  throw new Error(
    "Both .env.age and WORKER_SECRETS are configured. Keep one source of truth; values are not logged.",
  );
}
let secretValues;
const clientValues = {};
if (sealed) {
  const identities = await readIdentity();
  if (!identities.length)
    throw new Error(
      "Cannot decrypt .env.age: no age identity. Set the AGE_KEY production secret or restore your local key. __CF_STACK_DOCS__/environment.html",
    );
  let sealedValues;
  try {
    sealedValues = await readSealedValues(root, identities);
  } catch {
    throw new Error("Cannot decrypt .env.age with the available identity. Values are not logged.");
  }
  const declared = manifest.secrets ?? [];
  const missing = declared.filter((name) => !sealedValues.has(name));
  const undeclared = [...sealedValues.keys()].filter(
    (name) => !isPublicName(name) && !declared.includes(name),
  );
  if (missing.length || undeclared.length) {
    throw new Error(
      `Sealed env does not match resources.json. Missing: ${missing.join(", ") || "none"}; undeclared: ${undeclared.join(", ") || "none"}. Fix names, then run env:seal. __CF_STACK_DOCS__/environment.html`,
    );
  }
  secretValues = Object.fromEntries(declared.map((name) => [name, sealedValues.get(name)]));
  for (const [name, value] of sealedValues) if (isPublicName(name)) clientValues[name] = value;
} else {
  try {
    secretValues = JSON.parse(env.CF_STACK_WORKER_SECRETS || "{}");
  } catch {
    throw new Error("WORKER_SECRETS is not valid JSON. Its contents are intentionally withheld.");
  }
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
const runtimeEnv = {
  ...env,
  TF_IN_AUTOMATION: "true",
  TF_INPUT: "false",
  TF_VAR_cloudflare_account_id: env.CLOUDFLARE_ACCOUNT_ID,
  CF_STACK_DEPLOY: "1",
};
const buildEnv = { ...runtimeEnv };
for (const key of [
  "CLOUDFLARE_API_TOKEN",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "CF_STACK_WORKER_SECRETS",
  "CF_STACK_AGE_KEY",
])
  delete buildEnv[key];
delete runtimeEnv.CF_STACK_AGE_KEY;
delete runtimeEnv.CF_STACK_WORKER_SECRETS;
// Vite reads VITE_* from the process environment at build time; these are public by definition.
for (const [name, value] of Object.entries(clientValues)) buildEnv[name] = value;
buildEnv.CF_STACK_SECRET_NAMES = Object.keys(secretValues).join(",");
runtimeEnv.CF_STACK_SECRET_NAMES = buildEnv.CF_STACK_SECRET_NAMES;
function run(command, args, { capture = false, build = false } = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: build ? buildEnv : runtimeEnv,
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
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
await mkdir(new URL("../.cf-stack/", import.meta.url), { recursive: true, mode: 0o700 });
try {
  run("terraform", [
    "-chdir=terraform",
    "init",
    "-input=false",
    `-backend-config=bucket=${env.TF_STATE_BUCKET}`,
    `-backend-config=endpoints={s3="https://${env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com"}`,
  ]);
  run("terraform", ["-chdir=terraform", "fmt", "-check"]);
  run("terraform", ["-chdir=terraform", "validate"]);
  run("terraform", [
    "-chdir=terraform",
    "plan",
    "-input=false",
    "-lock-timeout=120s",
    "-out=../" + planPath,
  ]);
  const plan = JSON.parse(
    run("terraform", ["-chdir=terraform", "show", "-json", "../" + planPath], { capture: true }),
  );
  authorizePlan(plan, manifest, env);
  run("terraform", ["-chdir=terraform", "apply", "-input=false", "../" + planPath]);
  const outputs = JSON.parse(
    run("terraform", ["-chdir=terraform", "output", "-json"], { capture: true }),
  );
  await writeFile(
    new URL("../.cf-stack/bindings.json", import.meta.url),
    JSON.stringify(outputs.cf_stack_bindings?.value ?? {}),
    { mode: 0o600 },
  );
  run(process.execPath, ["scripts/migrate.mjs"]);
  run("npm", ["run", "build"], { build: true });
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
  run(cf, ["deploy", "--prebuilt", "--mode", "production", "--no-provision", ...secretArgs]);
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/subdomain`,
    {
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      signal: AbortSignal.timeout(15_000),
    },
  );
  const subdomain = (await response.json()).result?.subdomain;
  if (!response.ok || !/^[a-z0-9-]+$/.test(subdomain ?? ""))
    throw new Error("Cannot determine workers.dev URL; verify account subdomain initialization.");
  const url = `https://${manifest.project.name}.${subdomain}.workers.dev`;
  let healthy = false;
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const check = await fetch(`${url}/health`, {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      const body = await check.json();
      healthy =
        check.ok &&
        body.ok === true &&
        body.projectId === manifest.project.id &&
        body.revision === env.GITHUB_SHA;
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
  if (env.GITHUB_STEP_SUMMARY)
    await writeFile(
      env.GITHUB_STEP_SUMMARY,
      `## Production\n\n[Open Worker](${url}) · health and revision verified.\n`,
      { flag: "a" },
    );
} finally {
  await unlink(new URL("../" + secretsPath, import.meta.url)).catch(() => {});
  await unlink(new URL("../" + planPath, import.meta.url)).catch(() => {});
}
