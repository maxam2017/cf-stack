import type { Route } from "./+types/home";
import { cloudflareContext } from "../context.ts";

export function loader({ context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  return {
    projectId: env.CF_STACK_PROJECT_ID,
    revision: env.CF_STACK_REVISION,
  };
}

export default function Home({ loaderData }: Route.ComponentProps) {
  return (
    <main>
      <h1>Hello from the server</h1>
      <p>
        This HTML was rendered by the Worker. <code>{loaderData.projectId}</code> is running
        revision <code>{loaderData.revision}</code>.
      </p>
      <p>
        Edit <code>app/routes/home.tsx</code> and the page updates without a full reload.
      </p>
    </main>
  );
}
