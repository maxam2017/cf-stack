import test from "node:test";
import assert from "node:assert/strict";
import { loader as health } from "../app/routes/health.ts";
import { loader as api } from "../app/routes/api.ts";

const env = {
  CF_STACK_PROJECT_ID: "test-project",
  CF_STACK_REVISION: "test-revision",
  API_KEY: "never-return",
};
const context = { get: () => ({ env, ctx: {} }) };

test("/health identifies this deployment without exposing secrets", async () => {
  const response = health({ context });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    ok: true,
    projectId: env.CF_STACK_PROJECT_ID,
    revision: env.CF_STACK_REVISION,
  });
});

test("unmatched API paths return JSON 404", async () => {
  const response = api();
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.deepEqual(await response.json(), { error: "Not found" });
});
