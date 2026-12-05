import { Hono } from "hono";

export const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) => c.json({
  ok: true,
  projectId: c.env.CF_STACK_PROJECT_ID,
  revision: c.env.CF_STACK_REVISION,
}, 200, { "cache-control": "no-store" }));

app.get("/api/hello", (c) => c.json({ message: "Hello from Hono." }));

// Unknown API routes must never fall through to an SPA HTML response.
app.all("/api", (c) => c.json({ error: "Not found" }, 404));
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
app.onError((_error, c) => c.json({ error: "Internal server error" }, 500));
