import type { Route } from "./+types/health";
import { cloudflareContext } from "../context.ts";

export function loader({ context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  return Response.json(
    {
      ok: true,
      projectId: env.CF_STACK_PROJECT_ID,
      revision: env.CF_STACK_REVISION,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
