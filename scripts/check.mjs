import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
let count = 0;
async function check(path) {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const file = join(path, entry.name);
    if (entry.isDirectory()) await check(file);
    else if (/\.(mjs|js)$/.test(entry.name)) {
      const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
      if (result.status !== 0) throw new Error(result.stderr);
      count++;
    }
  }
}
for (const dir of ["bin", "src", "dist", "scripts", "templates", "test"])
  await check(join(root, dir));
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const template = JSON.parse(
  await readFile(join(root, "templates/worker/package.json.template"), "utf8"),
);
if (pkg.devDependencies.cf !== template.devDependencies.cf)
  throw new Error("CLI contract and Worker template must pin the same cf version");
const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
if (lock.version !== pkg.version || lock.packages[""].version !== pkg.version)
  throw new Error("Package and lockfile versions must agree");
console.log(`Syntax checked ${count} JavaScript files; cf version pins agree.`);
