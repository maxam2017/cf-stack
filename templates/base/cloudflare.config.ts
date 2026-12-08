import { readFileSync, existsSync } from "node:fs";
import { bindings, defineConfig, exports as cfExports, triggers } from "cf/config";
import { localId } from "./scripts/local-id.mjs";
import { sharedStagingResourceName, usesAssets } from "./scripts/manifest.mjs";

const manifest = JSON.parse(readFileSync(new URL("./resources.json", import.meta.url), "utf8"));
const outputPath = new URL("./.cf-stack/bindings.json", import.meta.url);
const workerName =
  (process.env.CLOUDFLARE_PREVIEW_BUILD === "true" && process.env.CF_STACK_PREVIEW_WORKER) ||
  (process.env.CF_STACK_DEPLOY === "1" && process.env.CF_STACK_WORKER_NAME) ||
  manifest.project.name;
const deployed =
  process.env.CF_STACK_DEPLOY === "1" && existsSync(outputPath)
    ? JSON.parse(readFileSync(outputPath, "utf8"))
    : {};
const env: Record<
  string,
  | ReturnType<typeof bindings.text>
  | ReturnType<typeof bindings.kv>
  | ReturnType<typeof bindings.d1>
  | ReturnType<typeof bindings.r2>
  | ReturnType<typeof bindings.durableObject>
  | ReturnType<typeof bindings.secret>
  | ReturnType<typeof bindings.assets>
> = {
  CF_STACK_PROJECT_ID: bindings.text(manifest.project.id),
  CF_STACK_REVISION: bindings.text(
    (process.env.CLOUDFLARE_PREVIEW_BUILD === "true" && process.env.CF_STACK_PREVIEW_REVISION) ||
      process.env.GITHUB_SHA ||
      "local",
  ),
};
if (usesAssets(manifest.project.template)) env.ASSETS = bindings.assets();

for (const [binding, value] of Object.entries(manifest.resources)) {
  const resource = value as
    { type: "kv" | "d1" | "r2"; name: string } | { type: "do"; className: string };
  const output = deployed[binding];
  if (resource.type === "do") {
    env[binding] = bindings.durableObject({
      worker: workerName,
      exportName: resource.className,
    });
    continue;
  }
  const name =
    process.env.CF_STACK_DEPLOY === "1" && process.env.TF_VAR_cf_stack_shared_staging === "true"
      ? sharedStagingResourceName(manifest.project.id, binding, resource.name)
      : resource.name;
  if (
    process.env.CF_STACK_DEPLOY === "1" &&
    (!output || output.type !== resource.type || output.name !== name || !output.id)
  )
    throw new Error(
      `Missing or stale Terraform output for ${binding}; apply Terraform before deployment.`,
    );
  if (resource.type === "kv")
    env[binding] = bindings.kv({ id: output?.id ?? localId(manifest.project.id, binding, "kv") });
  if (resource.type === "d1")
    env[binding] = bindings.d1({
      name,
      id: output?.id ?? localId(manifest.project.id, binding, "d1"),
    });
  if (resource.type === "r2") env[binding] = bindings.r2({ name });
}
for (const name of new Set([
  ...(manifest.secrets ?? []),
  ...(process.env.CF_STACK_SECRET_NAMES ?? "").split(",").filter(Boolean),
])) {
  if (Object.hasOwn(env, name)) throw new Error(`Secret name conflicts with binding: ${name}`);
  env[name] = bindings.secret();
}

const webApp = manifest.project.template === "web-app";
const durableObjectExports = Object.fromEntries(
  Object.values(manifest.resources as Record<string, { type: string; className?: string }>)
    .filter(
      (resource): resource is { type: "do"; className: string } =>
        resource.type === "do" && typeof resource.className === "string",
    )
    .map((resource) => [resource.className, cfExports.durableObject({ storage: "sqlite" })]),
);

export default defineConfig({
  worker: {
    name: workerName,
    entrypoint: webApp ? "./workers/app.ts" : "./src/index.ts",
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: false,
    env,
    ...(Object.keys(durableObjectExports).length ? { exports: durableObjectExports } : {}),
    ...(usesAssets(manifest.project.template)
      ? {
          assets: {
            notFoundHandling: "none" as const,
            runWorkerFirst: ["/health", "/api", "/api/*"],
          },
        }
      : {}),
    triggers: manifest.crons.map((schedule: string) => triggers.scheduled({ schedule })),
  },
});
