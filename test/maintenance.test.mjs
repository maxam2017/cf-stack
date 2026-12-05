import test from "node:test";
import assert from "node:assert/strict";
import { StackError, errorResult, requireValue } from "../src/errors.mjs";
import { run, parseResponse, resultArray } from "../src/process.mjs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createManifest, validateManifest } from "../src/manifest.mjs";
import { createProject } from "../src/project.mjs";

test("every CLI implementation module is compiled TypeScript, not a JavaScript fallback", async () => {
  const sources = await readdir(new URL("../typed/", import.meta.url));
  const wrappers = await readdir(new URL("../src/", import.meta.url));
  const implementation = sources
    .filter((name) => name.endsWith(".mts") && !["main.mts", "contracts.mts"].includes(name))
    .map((name) => name.replace(/\.mts$/, ".mjs"))
    .sort();
  assert.deepEqual(wrappers.sort(), implementation);
  for (const name of wrappers) {
    const source = await readFile(new URL(`../src/${name}`, import.meta.url), "utf8");
    assert.equal(
      source.replace(/^\/\/.*\n/gm, "").trim(),
      `export * from "../dist/${name}";`,
      `${name} must not retain untyped implementation`,
    );
    await readFile(new URL(`../dist/${name}`, import.meta.url));
  }
  const entry = await readFile(new URL("../bin/cf-stack.js", import.meta.url), "utf8");
  assert.match(entry, /import "\.\.\/dist\/main\.mjs";/);
});

test("generated projects receive the actual standalone compiled modules, not re-export shims", async () => {
  const temp = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-typed-"));
  try {
    const directory = join(temp, "project");
    await createProject({ name: "typed-example", directory });
    for (const [source, target] of [
      ["manifest", "manifest"],
      ["envfile", "env"],
    ]) {
      const generated = await readFile(join(directory, `scripts/${target}.mjs`), "utf8");
      assert.equal(
        generated,
        await readFile(new URL(`../dist/${source}.mjs`, import.meta.url), "utf8"),
      );
      assert.doesNotMatch(generated, /(?:from|import)\s*["'](?:cf-stack|\.{1,2}\/)/);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("runtime manifest validation rejects non-string fields despite static input types", () => {
  const manifest = createManifest("typed-example");
  assert.throws(() => validateManifest({ ...manifest, $schema: 42 }), /schema must be a string/);
  assert.throws(
    () => validateManifest({ ...manifest, project: { ...manifest.project, name: 123 } }),
    /project.name/,
  );
  assert.throws(
    () => validateManifest({ ...manifest, resources: { DB: { type: "d1", name: 123 } } }),
    /invalid name/,
  );
});

test("typed error boundary preserves the public envelope and hides unknown errors", () => {
  const error = new StackError("EXAMPLE", "Safe diagnostic", {
    retryable: true,
    details: { step: "preview" },
    guide: "cli",
  });
  assert.deepEqual(errorResult(error), {
    schemaVersion: 1,
    ok: false,
    error: {
      code: "EXAMPLE",
      message: "Safe diagnostic",
      retryable: true,
      details: { step: "preview" },
      documentation: error.documentation,
    },
  });
  for (const unknown of [new Error("sensitive sentinel"), "sensitive sentinel", null]) {
    const result = errorResult(unknown);
    assert.equal(result.error.code, "INTERNAL_ERROR");
    assert.doesNotMatch(JSON.stringify(result), /sensitive sentinel/);
  }
  assert.throws(() => requireValue(false, "Missing input"), { code: "INVALID_INPUT", exitCode: 2 });
});

test("typed transport passes argv literally and withholds failed subprocess output", async () => {
  const value = "$(echo should-not-execute); literal argument";
  const result = await run(process.execPath, [
    "-e",
    "process.stdout.write(process.argv[1])",
    value,
  ]);
  assert.deepEqual(result, { code: 0, stdout: value, stderr: "" });
  await assert.rejects(
    run(process.execPath, ["-e", "console.error('sensitive sentinel'); process.exit(3)"]),
    (error) => {
      assert.equal(error.code, "COMMAND_FAILED");
      assert.equal(error.details.exitCode, 3);
      assert.doesNotMatch(JSON.stringify(errorResult(error)), /sensitive sentinel/);
      return true;
    },
  );
  const failed = await run(process.execPath, ["-e", "process.exit(3)"], { allowFailure: true });
  assert.equal(failed.code, 3);
});

test("tool response parsing keeps supported envelopes and rejects invalid input safely", () => {
  assert.deepEqual(parseResponse('{"result":[1]}'), { result: [1] });
  assert.deepEqual(resultArray([1]), [1]);
  assert.deepEqual(resultArray({ result: [1] }), [1]);
  assert.throws(() => parseResponse("sensitive sentinel"), { code: "INVALID_TOOL_RESPONSE" });
  for (const value of [null, false, "text", {}, { result: "not an array" }]) {
    assert.throws(() => resultArray(value), { code: "INVALID_TOOL_RESPONSE" });
  }
});
