import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";
import { app } from "../src/app.ts";

const env = {
  CF_STACK_PROJECT_ID: "test-project",
  CF_STACK_REVISION: "test-revision",
  API_KEY: "never-return",
};
app.get("/api/test-added-route", (c) => c.json({ added: true }));
test("/health identifies this deployment without exposing secrets", async () => {
  const response = await worker.fetch(new Request("https://example.com/health"), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    ok: true,
    projectId: env.CF_STACK_PROJECT_ID,
    revision: env.CF_STACK_REVISION,
  });
});
test("Hono routes requests and unknown API paths return JSON 404", async () => {
  const response = await worker.fetch(new Request("https://example.com/api/hello"), env);
  assert.deepEqual(await response.json(), { message: "Hello from Hono." });
  for (const path of ["/api", "/api/missing", "/missing"]) {
    const missing = await worker.fetch(new Request(`https://example.com${path}`), env);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "Not found" });
  }
});
test("additional API routes are not intercepted by the default 404 handler", async () => {
  const response = await worker.fetch(new Request("https://example.com/api/test-added-route"), env);
  assert.deepEqual(await response.json(), { added: true });
});
