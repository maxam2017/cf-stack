import test from "node:test";
import assert from "node:assert/strict";
import { StackError, errorResult, requireValue } from "../src/errors.mjs";
import { run, parseResponse, resultArray } from "../src/process.mjs";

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
