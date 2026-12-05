import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = {
  CF_STACK_PROJECT_ID: "test-project",
  CF_STACK_REVISION: "test-revision",
  ASSETS: {
    fetch: async () =>
      new Response("<!doctype html><title>SPA</title>", {
        headers: { "content-type": "text/html" },
      }),
  },
};
test("/health is a no-store Worker response, not the SPA", async () => {
  const response = await worker.fetch(new Request("https://example.com/health"), env);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    ok: true,
    projectId: env.CF_STACK_PROJECT_ID,
    revision: env.CF_STACK_REVISION,
  });
});
test("page requests use assets while unknown API paths never return HTML", async () => {
  const page = await worker.fetch(new Request("https://example.com/dashboard"), env);
  assert.match(await page.text(), /SPA/);
  for (const path of ["/api", "/api/missing"]) {
    const response = await worker.fetch(new Request(`https://example.com${path}`), env);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Not found" });
  }
});
