import { RouterContextProvider, createRequestHandler } from "react-router";
import { cloudflareContext } from "../app/context.ts";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const context = new RouterContextProvider();
    context.set(cloudflareContext, { env, ctx });
    return requestHandler(request, context);
  },
  async scheduled(_event: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
    // Add scheduled work here. Cron expressions live in resources.json.
  },
} satisfies ExportedHandler<Env>;
