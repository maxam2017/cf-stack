import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import assert from "node:assert/strict";
import { parseDocument } from "yaml";

const root = fileURLToPath(new URL("../", import.meta.url));

/** Local/offline release policy checks; reusable without installing scanners. */
export async function checkSecurityPolicy(base = root) {
  let actions = 0;
  for (const folder of [".github/workflows", "templates/base/.github/workflows"]) {
    for (const name of await readdir(join(base, folder))) {
      if (!/\.ya?ml$/.test(name)) continue;
      const path = join(base, folder, name);
      const doc = parseDocument(await readFile(path, "utf8"), { uniqueKeys: true });
      assert.equal(doc.errors.length, 0, `Invalid workflow YAML: ${folder}/${name}`);
      const walk = (value) => {
        if (!value || typeof value !== "object") return;
        if (typeof value.uses === "string") {
          assert.match(
            value.uses,
            /^(?:\.\/|[^@\s]+@[a-f0-9]{40}$)/,
            `External actions must use a full commit SHA: ${folder}/${name}`,
          );
          actions++;
        }
        if (typeof value.run === "string") {
          assert.doesNotMatch(
            value.run,
            /\$\{\{/,
            `Do not interpolate Actions expressions into shell code: ${folder}/${name}`,
          );
        }
        for (const nested of Object.values(value)) walk(nested);
      };
      walk(doc.toJS({ maxAliasCount: 50 }));
    }
  }
  const publish = await readFile(join(base, ".github/workflows/publish.yml"), "utf8");
  assert.match(publish, /npm publish --access public --provenance/);
  assert.doesNotMatch(publish, /NPM_CONFIG_PROVENANCE:\s*["']?false/);
  const workflow = parseDocument(publish).toJS();
  assert.equal(workflow.jobs.publish.needs, "security");
  assert.equal(workflow.jobs.publish.permissions.contents, "write");
  assert.equal(workflow.jobs.publish.permissions["id-token"], "write");
  assert.equal(workflow.jobs.security.uses, "./.github/workflows/security.yml");
  const release = workflow.jobs.publish.steps.find((step) => step.name === "Create GitHub Release");
  assert.ok(release, "publish must create a GitHub Release");
  assert.equal(release.if, "github.ref_type == 'tag'");
  assert.equal(release.env.GH_TOKEN, "${{ github.token }}");
  assert.match(release.run, /gh release create/);
  assert.match(release.run, /--notes-file/);
  const security = parseDocument(
    await readFile(join(base, ".github/workflows/security.yml"), "utf8"),
  ).toJS();
  assert.equal(security.permissions.contents, "read");
  const steps = security.jobs.scan.steps;
  assert.ok(steps.some((step) => step.run === "npm run security:check"));
  assert.ok(
    steps.some(
      (step) => step.with?.["fetch-depth"] === 0 && step.with?.["persist-credentials"] === false,
    ),
  );
  assert.ok(steps.every((step) => !step["continue-on-error"] && !step.if));
  return { actions };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await checkSecurityPolicy();
  console.log(
    `Security policy passed: ${result.actions} pinned/local action references; publishing requires security checks and provenance.`,
  );
}
