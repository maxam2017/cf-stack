import { app } from "./app.ts";

app.notFound((c) => {
  const path = c.req.path;
  if (path === "/api" || path.startsWith("/api/")) {
    return c.json({ error: "Not found" }, 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
    // Add scheduled work here. Cron expressions live in resources.json.
  },
} satisfies ExportedHandler<Env>;
