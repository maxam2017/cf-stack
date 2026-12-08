// Copied into generated projects: no dependency on cf-stack at runtime.
import { createHash, randomUUID } from "node:crypto";

/** Physical names for staging resources when the account also hosts production. */
export function sharedStagingResourceName(projectId: string, binding: string, name: string) {
  const suffix = createHash("sha256").update(`${projectId}:${binding}:${name}`).digest("hex");
  return `cfstg-${projectId.slice(0, 8)}-${suffix.slice(0, 24)}`;
}

export type ResourceType = "kv" | "d1" | "r2" | "do";
export type Template = "worker" | "web-app";
export type Resource =
  | {
      type: "kv" | "d1" | "r2";
      name: string;
    }
  | {
      type: "do";
      className: string;
    };
export interface Manifest {
  $schema?: string;
  schemaVersion: 1;
  project: { name: string; id: string; visibility: "private" | "public"; template?: Template };
  resources: Record<string, Resource>;
  crons: string[];
  secrets?: string[];
}
const DEFAULT_BINDINGS: Record<string, string> = {
  kv: "CACHE",
  d1: "DB",
  r2: "FILES",
  do: "DO",
};
export const TEMPLATES = ["worker", "web-app"];
export const usesAssets = (template?: string) => template === "web-app";
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,62}$/;

export function suggestBinding(type: string = "", resources: Record<string, unknown> = {}) {
  const base = DEFAULT_BINDINGS[type] ?? "RESOURCE";
  let candidate = base;
  for (let index = 2; Object.hasOwn(resources, candidate); index++) candidate = `${base}_${index}`;
  return candidate;
}

export class BindingConflictError extends Error {
  constructor(
    public binding: string,
    public existingType: string,
    public requestedType: string,
    public suggestedBinding: string,
  ) {
    super(
      `Binding ${binding} already exists for ${existingType.toUpperCase()}. All resources share Worker env names; choose another ${requestedType.toUpperCase()} binding, e.g. ${suggestedBinding}. Nothing was overwritten.`,
    );
    this.name = "BindingConflictError";
    this.binding = binding;
    this.existingType = existingType;
    this.requestedType = requestedType;
    this.suggestedBinding = suggestedBinding;
  }
}

export function bindingIssue(
  binding: unknown,
  {
    type = "",
    resources = {},
    allowExisting = false,
    name,
    template,
  }: {
    type?: string;
    resources?: Record<string, { type: string; name?: string }>;
    allowExisting?: boolean;
    name?: string;
    template?: string;
  } = {},
) {
  if (typeof binding !== "string" || !/^[A-Z][A-Z0-9_]{0,62}$/.test(binding)) {
    return `Use an uppercase code binding (e.g. ${suggestBinding(type, resources)}): letters, digits and underscores, up to 63 characters.`;
  }
  if (binding.startsWith("CF_STACK_")) return "CF_STACK_ is reserved. Choose another binding name.";
  if (binding === "ASSETS" && usesAssets(template))
    return "ASSETS is reserved for static assets in this template.";
  if (Object.hasOwn(resources, binding)) {
    const existing = resources[binding];
    if (allowExisting && existing.type === type && (!name || existing.name === name))
      return undefined;
    return new BindingConflictError(binding, existing.type, type, suggestBinding(type, resources))
      .message;
  }
}

/**
 * Validate the on-disk contract before using names in generated code or tools.
 * Physical names are persistent identities, not labels to regenerate on retry.
 * Keep this module standalone: projects receive a copy, not a CLI dependency.
 */
export function validateManifest(input: unknown): Manifest {
  // The assertion is confined to this runtime validator; callers receive the
  // domain type only after all persisted fields have passed the checks below.
  const value = input as Manifest;
  const fail = (message: string): never => {
    throw new Error(`Invalid resources.json: ${message}`);
  };
  if (!value || value.schemaVersion !== 1) fail("schemaVersion must be 1");
  if (value.$schema !== undefined && typeof value.$schema !== "string")
    fail("$schema must be a string");
  if (
    typeof value.project?.name !== "string" ||
    !/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(value.project.name)
  ) {
    fail("project.name must be a lowercase slug of 3–32 characters");
  }
  if (
    typeof value.project?.id !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      value.project?.id ?? "",
    )
  ) {
    fail("project.id must be a UUID v4; keep it stable");
  }
  if (!["private", "public"].includes(value.project?.visibility))
    fail("visibility must be private or public");
  if (value.project.template !== undefined && !TEMPLATES.includes(value.project.template))
    fail("unsupported project.template");
  if (!value.resources || Array.isArray(value.resources) || typeof value.resources !== "object")
    fail("resources must be an object");
  const names = new Set();
  for (const [binding, resource] of Object.entries(value.resources)) {
    if (!/^[A-Z][A-Z0-9_]{0,62}$/.test(binding) || binding.startsWith("CF_STACK_"))
      fail(`invalid or reserved binding ${binding}`);
    if (binding === "ASSETS" && usesAssets(value.project.template))
      fail("ASSETS is reserved for static assets in this template");
    if (!["kv", "d1", "r2", "do"].includes(resource?.type)) fail(`unsupported type for ${binding}`);
    const identity = resource.type === "do" ? resource.className : resource.name;
    if (
      resource.type === "do"
        ? typeof resource.className !== "string" || !/^[A-Z][A-Za-z0-9]{0,62}$/.test(identity)
        : typeof resource.name !== "string" || !/^[a-z][a-z0-9-]{1,61}[a-z0-9]$/.test(identity)
    )
      fail(`invalid ${resource.type === "do" ? "class name" : "name"} for ${binding}`);
    if (
      resource.type !== "do" &&
      resource.name === `${value.project.name}-tfstate-${value.project.id.slice(0, 8)}`
    )
      fail("the state bucket cannot be an application resource");
    const uniqueIdentity = `${resource.type}:${identity}`;
    if (names.has(uniqueIdentity)) fail(`duplicate resource identity ${identity}`);
    names.add(uniqueIdentity);
    if (
      Object.keys(resource).some(
        (key) => key !== "type" && key !== (resource.type === "do" ? "className" : "name"),
      )
    )
      fail(`unknown fields for ${binding}`);
  }
  if (
    !Array.isArray(value.crons) ||
    value.crons.some(
      (cron) =>
        typeof cron !== "string" || cron.length > 128 || cron.trim().split(/\s+/).length !== 5,
    )
  ) {
    fail("crons must contain five-field cron expressions");
  }
  if (new Set(value.crons).size !== value.crons.length) fail("duplicate cron expression");
  if (value.secrets !== undefined) {
    if (!Array.isArray(value.secrets)) fail("secrets must be an array of names");
    const seen = new Set();
    for (const name of value.secrets) {
      if (typeof name !== "string" || !SECRET_NAME.test(name) || name.startsWith("CF_STACK_"))
        fail(`invalid or reserved secret name ${String(name)}`);
      if (name.startsWith("VITE_")) fail(`${name} is public; VITE_ names are not server secrets`);
      if (seen.has(name)) fail(`duplicate secret ${name}`);
      if (Object.hasOwn(value.resources, name))
        fail(`secret ${name} conflicts with a resource binding`);
      if (name === "ASSETS" && usesAssets(value.project.template))
        fail("ASSETS is reserved for static assets in this template");
      seen.add(name);
    }
  }
  if (
    Object.keys(value).some(
      (key) =>
        !["$schema", "schemaVersion", "project", "resources", "crons", "secrets"].includes(key),
    )
  )
    fail("unknown top-level fields");
  if (
    Object.keys(value.project).some(
      (key) => !["name", "id", "visibility", "template"].includes(key),
    )
  )
    fail("unknown project fields");
  return value;
}

export function createManifest(name: string, visibility = "private", template = "worker") {
  return validateManifest({
    $schema: "./resources.schema.json",
    schemaVersion: 1,
    project: { name, id: randomUUID(), visibility, template },
    resources: {},
    crons: [],
    secrets: [],
  });
}

export function withSecret(manifest: Manifest, name: string) {
  if (!SECRET_NAME.test(name) || name.startsWith("CF_STACK_"))
    throw new Error(
      "Secret names use uppercase letters, digits and underscores; CF_STACK_ is reserved.",
    );
  if (name.startsWith("VITE_"))
    throw new Error("VITE_ names are public build-time values, not server secrets.");
  if (Object.hasOwn(manifest.resources, name))
    throw new Error(`Secret ${name} conflicts with a resource binding.`);
  if (name === "ASSETS" && usesAssets(manifest.project.template))
    throw new Error("ASSETS is reserved for static assets in this template.");
  if ((manifest.secrets ?? []).includes(name)) return manifest;
  return validateManifest({ ...manifest, secrets: [...(manifest.secrets ?? []), name] });
}

export function withoutSecret(manifest: Manifest, name: string) {
  if (!(manifest.secrets ?? []).includes(name)) return manifest;
  return validateManifest({
    ...manifest,
    secrets: (manifest.secrets ?? []).filter((entry) => entry !== name),
  });
}

export function defaultDurableObjectClass(binding: string) {
  return binding
    .toLowerCase()
    .split("_")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
}

export function withResource(
  manifest: Manifest,
  type: string,
  binding: string,
  name?: string,
  className?: string,
) {
  if (!["kv", "d1", "r2", "do"].includes(type))
    throw new Error("Resource type must be kv, d1, r2, or do");
  if ((manifest.secrets ?? []).includes(binding))
    throw new Error(`Binding ${binding} conflicts with a declared secret.`);
  if (Object.hasOwn(manifest.resources, binding)) {
    throw new BindingConflictError(
      binding,
      manifest.resources[binding].type,
      type,
      suggestBinding(type, manifest.resources),
    );
  }
  if (type === "do") {
    if (name) throw new Error("Durable Objects use --class-name, not --name.");
    const resolvedClassName = className ?? defaultDurableObjectClass(binding);
    if (!/^[A-Z][A-Za-z0-9]{0,62}$/.test(resolvedClassName))
      throw new Error("Durable Object class names must be PascalCase identifiers.");
    return validateManifest({
      ...manifest,
      resources: {
        ...manifest.resources,
        [binding]: { type, className: resolvedClassName },
      },
    });
  }
  if (className) throw new Error("--class-name is only valid for Durable Objects.");
  // The random project UUID supplies entropy. Deriving the short suffix keeps
  // offline previews and actual adds identical; persisted names are never rebuilt.
  const suffix = createHash("sha256")
    .update(`${manifest.project.id}:${type}:${binding}`)
    .digest("hex")
    .slice(0, 6);
  const resourceName = name ?? `${manifest.project.name}-${type}-${suffix}`;
  return validateManifest({
    ...manifest,
    resources: { ...manifest.resources, [binding]: { type, name: resourceName } },
  });
}
