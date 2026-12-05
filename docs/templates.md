# Project templates

Select a template when creating a project:

```sh
npx cf-stack create my-api --template backend
npx cf-stack create my-web --template frontend
npx cf-stack create my-app --template fullstack
```

Without `--template`, non-interactive creation uses `worker`. The interactive
wizard asks which template to use, with `worker` selected by default.

| Template | Stack | Application entry points |
| --- | --- | --- |
| `worker` | TypeScript Worker | `src/index.ts` |
| `backend` | Hono + TypeScript | `src/app.ts`, `src/index.ts` |
| `frontend` | React + Vite + TypeScript | `src/client/App.tsx`, `src/index.ts` |
| `fullstack` | React + Vite + Hono | `src/client/App.tsx`, `src/app.ts`, `src/index.ts` |

All templates use the same resources.json, Terraform, state bucket, migrations,
production guard and GitHub deployment workflows. Generated projects do not
depend on cf-stack to develop or deploy.

## Worker

The default template has no frontend or routing library. It exports fetch and
scheduled handlers and includes a revision-aware `/health` endpoint.

## Backend

Hono provides routing and middleware. The example `GET /api/hello` returns JSON.
Bindings are available through `c.env`. Request validation, authentication,
ORMs and OpenAPI generation are not preconfigured.

## Frontend

React renders a client-side SPA. Vite builds it for Workers Static Assets.
`index.html` is the client entry; application code lives in `src/client/`.
The Worker retains `/health` and a scheduled handler.

SPA fallback serves the client app for page routes such as `/dashboard`.
`/health`, `/api` and `/api/*` run the Worker first. Unknown API paths return
JSON 404 rather than the SPA, including in the frontend template.

`ASSETS` is a reserved binding for frontend and fullstack projects. Do not use
it as a KV/D1/R2 binding or application secret.

## Fullstack

React and Hono share one Worker and one origin. The sample client calls
`/api/hello` using a relative URL; there is no separate API server or CORS setup.
Keep resource access and secrets in `src/app.ts` or other server modules.

This is an SPA + API template, not an SSR framework. It does not include
Server Components, Server Actions, file-based routing, framework-level caching
or an authentication system. Add client routing or validation as needed.

## Styling

Frontend and fullstack applications import `src/client/style.css` from
`main.tsx`. Vite processes plain CSS and fingerprints the self-hosted Inter and
JetBrains Mono font files. The sample theme follows the documentation palette,
including light and dark color schemes. No Tailwind, CSS-in-JS or component
library is configured; add one if the project needs it.

## Local development

```sh
cd my-app
npm install
npm run dev
```

The Cloudflare Vite plugin runs Worker code locally with emulated bindings.
Backend and fullstack server changes reload automatically; Worker process
memory may reset. Frontend and fullstack use React Fast Refresh through Vite
HMR. One command starts the frontend and Worker.

`npm run check` runs generated tests, TypeScript checks and production builds.
Generated CI still requires `package-lock.json`. Other package managers can
launch cf-stack, but use npm to install generated project dependencies.

## Deployment and configuration

Use the normal [setup](setup.md) flow. Frontend projects still need the
per-project R2 state bucket even when application resources are empty.
`npm run build` builds the Worker and, for web templates, the client assets.
Deployment uses that build output with `cf deploy --prebuilt --no-provision`.

Secrets belong in the Worker environment, never in browser code. `VITE_*`
variables are public and become part of the client bundle. Do not import
server modules from the client.

The selected template is stored in `project.template` in resources.json.
Older manifests without this field remain worker projects. Changing the field
does not convert existing application files; automatic template switching or
upgrading is not supported. `add` preserves the template and user code.
