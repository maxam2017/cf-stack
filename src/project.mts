/**
 * Scaffold independent projects and update only CLI-owned manifest/type files.
 * Resource additions must never replace application source or custom Terraform.
 */
import { readdir, readFile, writeFile, mkdir, lstat } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createManifest,
  withResource,
  defaultDurableObjectClass,
  withSecret,
  withoutSecret,
  validateManifest,
  BindingConflictError,
  TEMPLATES,
  usesAssets,
} from "./manifest.mjs";
import { templateCatalog } from "./templates.mjs";
import { atomicJson, readJson, withLock } from "./files.mjs";
import { requireValue, StackError, DOCS } from "./errors.mjs";
import type { Manifest } from "./manifest.mjs";
import type { PackageJson } from "./contracts.mjs";

const templateRoot = fileURLToPath(new URL("../templates/", import.meta.url));
export const TYPES = ["kv", "d1", "r2", "do"];

function manifestFailure(error: unknown) {
  if (error instanceof StackError) return error;
  if (error instanceof BindingConflictError) {
    return new StackError("BINDING_CONFLICT", error.message, {
      exitCode: 3,
      guide: "resources",
      details: {
        binding: error.binding,
        existingType: error.existingType,
        requestedType: error.requestedType,
        suggestedBinding: error.suggestedBinding,
      },
    });
  }
  return new StackError(
    "INVALID_MANIFEST",
    error instanceof Error ? error.message : "Invalid manifest",
    { exitCode: 2 },
  );
}

export const resourceSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "cf-stack resources",
  type: "object",
  additionalProperties: false,
  required: ["schemaVersion", "project", "resources", "crons"],
  properties: {
    $schema: { type: "string" },
    schemaVersion: { const: 1 },
    project: {
      type: "object",
      additionalProperties: false,
      required: ["name", "id", "visibility"],
      properties: {
        name: { type: "string", pattern: "^[a-z][a-z0-9-]{1,30}[a-z0-9]$" },
        id: { type: "string", format: "uuid" },
        visibility: { enum: ["private", "public"] },
        template: { enum: TEMPLATES },
      },
    },
    resources: {
      type: "object",
      propertyNames: { pattern: "^(?!CF_STACK_)[A-Z][A-Z0-9_]{0,62}$" },
      additionalProperties: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "name"],
            properties: {
              type: { enum: ["kv", "d1", "r2"] },
              name: { type: "string", pattern: "^[a-z][a-z0-9-]{1,61}[a-z0-9]$" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "className"],
            properties: {
              type: { const: "do" },
              className: { type: "string", pattern: "^[A-Z][A-Za-z0-9]{0,62}$" },
            },
          },
        ],
      },
    },
    crons: { type: "array", uniqueItems: true, items: { type: "string", maxLength: 128 } },
    secrets: {
      type: "array",
      uniqueItems: true,
      items: { type: "string", pattern: "^(?!CF_STACK_)(?!VITE_)[A-Z][A-Z0-9_]{0,62}$" },
    },
  },
  allOf: [
    {
      if: {
        properties: {
          project: {
            required: ["template"],
            properties: { template: { enum: ["web-app"] } },
          },
        },
      },
      then: {
        properties: {
          resources: { propertyNames: { not: { const: "ASSETS" } } },
          secrets: { items: { not: { const: "ASSETS" } } },
        },
      },
    },
  ],
};

export async function loadProject(root: string) {
  const manifest = await readJson(join(root, "resources.json"));
  requireValue(
    manifest,
    "No resources.json found. Run this command inside a cf-stack project or pass --directory.",
  );
  try {
    return validateManifest(manifest);
  } catch (error) {
    throw manifestFailure(error);
  }
}

const binaryAssets = /\.(?:woff2?|png|jpe?g|gif|ico|webp|avif)$/i;

async function collectTemplates(
  source: string,
  prefix: string,
  files: Map<string, string | Buffer>,
) {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const filename =
      entry.name === "gitignore.template" ? ".gitignore" : entry.name.replace(/\.template$/, "");
    const relative = join(prefix, filename);
    if (entry.isDirectory()) await collectTemplates(join(source, entry.name), relative, files);
    else {
      const content = await readFile(join(source, entry.name));
      files.set(relative, binaryAssets.test(entry.name) ? content : content.toString("utf8"));
    }
  }
}

async function copyTemplates(target: string, name: string, template: string) {
  const spec = templateCatalog[template];
  const files = new Map<string, string | Buffer>();
  for (const layer of spec.layers) await collectTemplates(join(templateRoot, layer), "", files);
  const pkg = JSON.parse(String(files.get("package.json"))) as PackageJson;
  if (spec.dependencies) pkg.dependencies = { ...pkg.dependencies, ...spec.dependencies };
  if (spec.devDependencies)
    pkg.devDependencies = { ...pkg.devDependencies, ...spec.devDependencies };
  if (spec.scripts) pkg.scripts = { ...pkg.scripts, ...spec.scripts };
  files.set("package.json", JSON.stringify(pkg, null, 2) + "\n");
  for (const [relative, value] of files) {
    const output = join(target, relative);
    await mkdir(dirname(output), { recursive: true });
    const content =
      typeof value === "string"
        ? value
            .replaceAll("__PROJECT_NAME__", name)
            .replaceAll("__CF_STACK_DOCS__", DOCS)
            .replaceAll("__TEMPLATE_ID__", template)
            .replaceAll("__TEMPLATE_STACK__", spec.stack)
        : value;
    await writeFile(output, content, { flag: "wx" });
  }
}

export async function writeTypes(root: string, manifest: Manifest) {
  const src = join(root, "src");
  let srcStat;
  try {
    srcStat = await lstat(src);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await mkdir(src, { recursive: true });
    srcStat = await lstat(src);
  }
  requireValue(!srcStat.isSymbolicLink(), "Refusing symlinked src directory");
  const path = join(root, "src/env.d.ts");
  try {
    const stat = await lstat(path);
    requireValue(!stat.isSymbolicLink(), "Refusing symlinked src/env.d.ts");
    const content = await readFile(path, "utf8");
    requireValue(
      content.startsWith("// Generated from resources.json."),
      "src/env.d.ts is not owned by cf-stack; refusing to overwrite it.",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const types = {
    kv: "KVNamespace",
    d1: "D1Database",
    r2: "R2Bucket",
    do: "DurableObjectNamespace",
  };
  await writeFile(
    path,
    [
      "// Generated from resources.json. Edit resources.json, not this file.",
      "interface Env {",
      "  CF_STACK_PROJECT_ID: string;",
      "  CF_STACK_REVISION: string;",
      ...(usesAssets(manifest.project.template) ? ["  ASSETS: Fetcher;"] : []),
      ...Object.entries(manifest.resources).map(
        ([binding, item]) => `  ${binding}: ${types[item.type]};`,
      ),
      ...(manifest.secrets ?? []).map((name) => `  ${name}: string;`),
      "}",
      "",
    ].join("\n"),
  );
}

async function reconcileResources(root: string, manifest: Manifest) {
  try {
    requireValue(
      !(await lstat(join(root, "migrations"))).isSymbolicLink(),
      "Refusing symlinked migrations directory",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  for (const [binding, resource] of Object.entries(manifest.resources)) {
    if (resource.type !== "d1") continue;
    const path = join(root, "migrations", binding);
    await mkdir(path, { recursive: true });
    if ((await lstat(path)).isSymbolicLink())
      throw new StackError("UNSAFE_PATH", "Refusing symlinked migrations directory", {
        exitCode: 6,
      });
    await writeFile(join(path, ".gitkeep"), "", { flag: "wx" }).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
  }
  await writeTypes(root, manifest);
}

export async function createProject({
  name,
  directory,
  visibility = "private",
  template = "worker",
  resources = [],
  crons = [],
  secrets = [],
  dryRun = false,
}: {
  name: string;
  directory?: string;
  visibility?: string;
  template?: string;
  resources?: string[];
  crons?: string[];
  secrets?: string[];
  dryRun?: boolean;
}) {
  requireValue(TEMPLATES.includes(template), `--template must be ${TEMPLATES.join(", ")}`);
  let manifest;
  try {
    manifest = createManifest(name, visibility, template);
    for (const entry of resources) {
      const [type, binding, className, extra] = entry.split(":");
      requireValue(
        type && binding && !extra && (type === "do" || className === undefined),
        "--resource must be type:BINDING, or do:BINDING:ClassName",
      );
      manifest = withResource(manifest, type, binding, undefined, className);
    }
    for (const secret of secrets) manifest = withSecret(manifest, secret);
    manifest = validateManifest({ ...manifest, crons });
  } catch (error) {
    throw manifestFailure(error);
  }
  const root = resolve(directory ?? name);
  try {
    await lstat(root);
    throw new StackError(
      "PATH_EXISTS",
      `Target already exists: ${root}. No files were overwritten.`,
      { exitCode: 3 },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (dryRun)
    return {
      dryRun: true,
      directory: root,
      name,
      visibility,
      template,
      resources,
      crons,
      remoteChanges: false,
    };
  await mkdir(dirname(root), { recursive: true });
  await mkdir(root); // Exclusive target creation; never overwrite an existing directory.
  await copyTemplates(root, name, template);
  await writeFile(
    join(root, "scripts/manifest.mjs"),
    await readFile(new URL("./manifest.mjs", import.meta.url)),
  );
  await writeFile(
    join(root, "scripts/env.mjs"),
    await readFile(new URL("./envfile.mjs", import.meta.url)),
  );
  await atomicJson(join(root, "resources.json"), manifest);
  await atomicJson(join(root, "resources.schema.json"), resourceSchema);
  await reconcileResources(root, manifest);
  return {
    directory: root,
    projectId: manifest.project.id,
    name,
    visibility,
    template,
    resources: manifest.resources,
    remoteChanges: false,
  };
}

export async function addResource({
  directory = process.cwd(),
  type,
  binding,
  name,
  className,
  cron,
  dryRun = false,
}: {
  directory?: string;
  type: string;
  binding?: string;
  name?: string;
  className?: string;
  cron?: string;
  dryRun?: boolean;
}) {
  const root = resolve(directory);
  await loadProject(root); // Never create lock metadata outside a valid project.
  const apply = async () => {
    const manifest = await loadProject(root);
    let updated;
    let unchanged = false;
    try {
      if (type === "cron") {
        requireValue(cron, "add cron requires --schedule");
        unchanged = manifest.crons.includes(cron);
        updated = validateManifest({
          ...manifest,
          crons: unchanged ? manifest.crons : [...manifest.crons, cron],
        });
      } else {
        requireValue(TYPES.includes(type), "Resource type must be kv, d1, r2, do, or cron");
        requireValue(binding, "Specify --binding, for example --binding DB");
        requireValue(
          type === "do" || className === undefined,
          "--class-name is only valid for Durable Objects.",
        );
        requireValue(
          type !== "do" || name === undefined,
          "Durable Objects use --class-name, not --name.",
        );
        const desiredClass = type === "do" ? (className ?? defaultDurableObjectClass(binding)) : "";
        const existing = manifest.resources[binding];
        if (existing) {
          const sameResource =
            existing.type === type &&
            (type === "do"
              ? existing.type === "do" && existing.className === desiredClass
              : existing.type !== "do" && (!name || existing.name === name));
          requireValue(
            sameResource,
            `Binding ${binding} already exists with different settings; nothing was overwritten.`,
          );
          updated = manifest;
          unchanged = true;
        } else updated = withResource(manifest, type, binding, name, className);
      }
    } catch (error) {
      throw manifestFailure(error);
    }
    if (!dryRun) {
      // Reconcile generated files before committing the source-of-truth edit.
      await reconcileResources(root, updated);
      if (!unchanged) await atomicJson(join(root, "resources.json"), updated);
    }
    return {
      dryRun,
      directory: root,
      unchanged,
      type,
      binding,
      resource: binding === undefined ? undefined : updated.resources[binding],
      crons: updated.crons,
      remoteChanges: false,
    };
  };
  return dryRun ? apply() : withLock(root, "project", apply);
}

async function assertSecretSupport(root: string) {
  // Projects scaffolded before 0.3.0 reject unknown manifest fields in their
  // own scripts/manifest.mjs. Refuse instead of writing a manifest that their
  // build cannot read.
  const script = await readFile(join(root, "scripts/manifest.mjs"), "utf8").catch(() => "");
  if (!script.includes("secrets")) {
    throw new StackError(
      "ENV_UPGRADE_REQUIRED",
      "This project was generated before 0.3.0 and its scripts do not support declared secrets. Create a new project, or update scripts/manifest.mjs, scripts/types.mjs, scripts/deploy.mjs, cloudflare.config.ts and the deploy workflow from the current template.",
      { exitCode: 4, guide: "environment" },
    );
  }
}

export async function addSecret({
  directory = process.cwd(),
  name,
  dryRun = false,
}: {
  directory?: string;
  name: string;
  dryRun?: boolean;
}) {
  const root = resolve(directory);
  await loadProject(root); // Never create lock metadata outside a valid project.
  await assertSecretSupport(root);
  const apply = async () => {
    const manifest = await loadProject(root);
    let updated;
    let unchanged;
    try {
      requireValue(name, "add secret requires a NAME");
      unchanged = (manifest.secrets ?? []).includes(name);
      updated = unchanged ? manifest : withSecret(manifest, name);
    } catch (error) {
      throw manifestFailure(error);
    }
    if (!dryRun) {
      await writeTypes(root, updated);
      if (!unchanged) await atomicJson(join(root, "resources.json"), updated);
    }
    return {
      dryRun,
      directory: root,
      unchanged,
      name,
      secrets: updated.secrets ?? [],
      remoteChanges: false,
    };
  };
  return dryRun ? apply() : withLock(root, "project", apply);
}

export async function removeSecret({
  directory = process.cwd(),
  name,
  dryRun = false,
}: {
  directory?: string;
  name: string;
  dryRun?: boolean;
}) {
  const root = resolve(directory);
  await loadProject(root);
  const apply = async () => {
    const manifest = await loadProject(root);
    const unchanged = !(manifest.secrets ?? []).includes(name);
    const updated = unchanged ? manifest : withoutSecret(manifest, name);
    if (!dryRun && !unchanged) {
      await writeTypes(root, updated);
      await atomicJson(join(root, "resources.json"), updated);
    }
    return {
      dryRun,
      directory: root,
      unchanged,
      name,
      secrets: updated.secrets ?? [],
      remoteChanges: false,
    };
  };
  return dryRun ? apply() : withLock(root, "project", apply);
}
