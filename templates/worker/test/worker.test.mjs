import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = { CF_STACK_PROJECT_ID: "test-project", CF_STACK_REVISION: "test-revision" };
test("/health identifies this deployment without exposing secrets", async () => {
  const response = await worker.fetch(new Request("https://example.com/health"), {
    ...env,
    API_KEY: "never-return",
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    ok: true,
    projectId: env.CF_STACK_PROJECT_ID,
    revision: env.CF_STACK_REVISION,
  });
});
test("unknown paths return 404", async () => {
  assert.equal((await worker.fetch(new Request("https://example.com/missing"), env)).status, 404);
});
