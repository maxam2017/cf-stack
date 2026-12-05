import { readFile, readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateManifest } from "./manifest.mjs";
import { localId } from "./local-id.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = validateManifest(
  JSON.parse(await readFile(new URL("../resources.json", import.meta.url), "utf8")),
);
const local = process.argv.includes("--local");
const outputs = local
  ? {}
  : JSON.parse(await readFile(new URL("../.cf-stack/bindings.json", import.meta.url), "utf8"));
for (const [binding, resource] of Object.entries(manifest.resources)) {
  if (resource.type !== "d1") continue;
  const dir = `migrations/${binding}`;
  const files = await readdir(new URL(`../${dir}/`, import.meta.url));
  if (!files.some((file) => file.endsWith(".sql"))) continue;
  const id = local ? localId(manifest.project.id, binding, "d1") : outputs[binding]?.id;
  if (!id) throw new Error(`Missing Terraform database ID for ${binding}`);
  const args = ["d1", "migrations", "apply", id, "--dir", dir, ...(local ? ["--local"] : [])];
  const result = spawnSync(`${root}/node_modules/.bin/cf`, args, {
    cwd: root,
    env: { ...process.env, CI: "true" },
    stdio: "inherit",
  });
  if (result.status !== 0)
    throw new Error(
      `Migration failed for ${binding}; Worker was not published. Earlier migrations may already be applied.`,
    );
}
