import { readFile, writeFile } from "node:fs/promises";
import { validateManifest, usesAssets } from "./manifest.mjs";

const root = new URL("../", import.meta.url);
const manifest = validateManifest(
  JSON.parse(await readFile(new URL("resources.json", root), "utf8")),
);
const types = {
  kv: "KVNamespace",
  d1: "D1Database",
  r2: "R2Bucket",
  do: "DurableObjectNamespace",
};
const fields = Object.entries(manifest.resources).map(
  ([binding, resource]) => `  ${binding}: ${types[resource.type]};`,
);
await writeFile(
  new URL("src/env.d.ts", root),
  [
    "// Generated from resources.json. Edit resources.json, not this file.",
    "interface Env {",
    "  CF_STACK_PROJECT_ID: string;",
    "  CF_STACK_REVISION: string;",
    ...(usesAssets(manifest.project.template) ? ["  ASSETS: Fetcher;"] : []),
    ...fields,
    ...(manifest.secrets ?? []).map((name) => `  ${name}: string;`),
    "}",
    "",
  ].join("\n"),
);
