# Build a server-rendered web app

Create a new React Router app that renders a greeting on a Worker and exposes a
JSON API. You will verify the rendered HTML without a browser and check that
unknown API paths still return JSON. No cloud account is required.

## Before you start

Install Node.js **22.23.0**, npm, and Git. This tutorial uses Node.js 22.23.0.
The CLI and generated project require `^22.23.0 || >=24.22.0`.

Check your tools:

```sh
node --version
npm --version
git --version
```

`node --version` should print `v22.23.0` for the tutorial version. You need an
internet connection to download packages. You do not need Terraform, a
Cloudflare login, or a GitHub login for these local steps.

## 1. Create your project

In a directory where you keep projects, run:

```sh
npx cf-stack create
```

Choose these answers:

| Prompt                                                         | Answer                               |
| -------------------------------------------------------------- | ------------------------------------ |
| Project name?                                                  | `hello-web`                          |
| Project template?                                              | `web-app`                            |
| GitHub repository visibility?                                  | Private                              |
| Which resources do you need?                                   | Leave all unselected and press Enter |
| Install project dependencies?                                  | No                                   |
| Set up Cloudflare/GitHub and perform the first deployment now? | No                                   |

The command creates local files. The visibility answer records your future
repository preference and does not create a GitHub repository.

```sh
cd hello-web
npm install
```

Your app uses React Router v8, React, and Vite. `workers/app.ts` receives Worker
requests. `app/routes.ts` maps URLs to route modules. The generated `/health`
route identifies the project and revision for deployment checks.

## 2. Render a greeting on the server

Replace all of `app/routes/home.tsx` with:

```tsx
import type { Route } from "./+types/home";

export function loader({ request }: Route.LoaderArgs) {
  const name = new URL(request.url).searchParams.get("name") ?? "reader";
  return { message: `Hello, ${name}!` };
}

export default function Home({ loaderData }: Route.ComponentProps) {
  return (
    <main>
      <h1>{loaderData.message}</h1>
      <p>This greeting was rendered on the Worker.</p>
      <a href="/api/greeting?name=Ada">Read the JSON greeting</a>
    </main>
  );
}
```

The loader runs on the Worker. React Router passes its result to the component
and renders the page as HTML. React hydrates the page in the browser.

Keep server credentials out of component code. This example needs no secrets
or resource bindings.

## 3. Add a JSON endpoint

Create `app/routes/greeting.ts` with:

```ts
import type { Route } from "./+types/greeting";

export function loader({ request }: Route.LoaderArgs) {
  const name = new URL(request.url).searchParams.get("name") ?? "reader";
  return Response.json({ message: `Hello, ${name}!` });
}
```

This module has no page component, so React Router treats it as a resource
route.

Replace all of `app/routes.ts` with:

```ts
import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("health", "routes/health.ts"),
  route("api", "routes/api.ts"),
  route("api/greeting", "routes/greeting.ts"),
  route("api/*", "routes/api-splat.ts"),
] satisfies RouteConfig;
```

Keep `app/routes/api.ts` and `app/routes/api-splat.ts` unchanged. They return JSON
404 responses for unknown API paths. Keep `/health` unchanged too.
The project generates the `+types` files when you run the development server
or type checker. Do not create those files yourself.

## 4. Run the page and API

Start the local app:

```sh
npm run dev -- --port 5173
```

Open `http://localhost:5173/` in your browser. Expect the heading
**Hello, reader!** and a link to the JSON endpoint.

Open `http://localhost:5173/?name=Ada`. The heading changes to **Hello, Ada!**.
Edit the paragraph in `home.tsx` and save. Vite updates the page during local
development.

In a second terminal, request the HTML:

```sh
curl -sS "http://localhost:5173/?name=Ada"
```

Expect an HTML document that contains `<h1>Hello, Ada!</h1>`. Because curl does
not execute browser JavaScript, this response verifies server rendering.

Request the JSON endpoint:

```sh
curl -i "http://localhost:5173/api/greeting?name=Ada"
```

Expect HTTP `200`, a JSON content type, and this body:

```json
{ "message": "Hello, Ada!" }
```

Without the query string, `/api/greeting` returns `{"message":"Hello, reader!"}`.

Check the API fallback and health route:

```sh
curl -i http://localhost:5173/api/missing
curl -sS http://localhost:5173/health
```

The first request returns HTTP `404` and `{"error":"Not found"}`, not an HTML
page. The second returns JSON with `ok: true`, `projectId`, and `revision`.

## 5. Check the production build

In the project directory, run:

```sh
npm run check
```

Expect the generated tests, route type generation, TypeScript checks, and
production build to succeed. This command does not deploy. Stop the
development server with Ctrl+C.

## Continue your project

You now have a server-rendered page and a JSON API in one Worker. The generated
project runs without cf-stack installed.

- Look up data bindings in the [resource reference](resources.md), or build a
  separate [D1 notes API](d1-project.md).
- Build a standalone Hono API with the [Worker project](worker-project.md).
- Choose another starting point in [projects](projects.md).
- Deploy when you are ready with [Cloudflare and GitHub setup](setup.md).
  That guide requires cloud accounts and approval for remote changes.
