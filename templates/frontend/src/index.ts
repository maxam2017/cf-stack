export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (pathname === "/health") {
      return Response.json(
        {
          ok: true,
          projectId: env.CF_STACK_PROJECT_ID,
          revision: env.CF_STACK_REVISION,
        },
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(_event: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
    // Add scheduled work here. Cron expressions live in resources.json.
  },
} satisfies ExportedHandler<Env>;
