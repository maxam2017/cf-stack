# Project templates

To build an app from scratch, follow the [JSON API](worker-project.md) or
[SSR web app](web-app-project.md) project. This page compares their generated
files and supported behavior.

Select a template when creating a project:

```sh
npx cf-stack create my-api --template worker
npx cf-stack create my-app --template web-app
```

Without `--template`, non-interactive creation uses `worker`. The interactive
wizard asks which template to use, with `worker` selected by default.

| Template  | Stack                          | Application entry points          |
| --------- | ------------------------------ | --------------------------------- |
| `worker`  | Hono + TypeScript              | `src/app.ts`, `src/index.ts`      |
| `web-app` | React Router v8 + Vite + React | `workers/app.ts`, `app/routes.ts` |

All templates use the same resources.json, Terraform, state bucket, migrations,
production guard and GitHub deployment workflows. Generated projects do not
depend on cf-stack to develop or deploy.

## Worker

Hono provides routing and middleware. `src/app.ts` defines `/health` and the
example `GET /api/hello`; `src/index.ts` exports the fetch and scheduled
handlers. Bindings are available through `c.env`. Request validation,
authentication, ORMs and OpenAPI generation are not preconfigured.

Use this template for a pure JSON API. It has no browser bundle and no static
asset handling.

## Web app

React Router v8 runs in framework mode with server-side rendering on the
Worker. `workers/app.ts` is the Worker entry and `app/routes.ts` configures
routes. The home page has a `loader` that runs on the server, so the first
response already contains HTML rendered from Worker data. The browser then
hydrates the page.

Resource routes return JSON and are not covered by HTML fallback:

- `GET /health` returns project and revision information with `no-store`.
- `GET /api` and unknown `/api/*` paths return a JSON 404.

Static assets are served before the Worker. `notFoundHandling` is `none`, so
any path that is not an asset reaches React Router; there is no SPA fallback.
The Cloudflare Vite plugin does not support React Router SPA mode, so
`web-app` always uses SSR. Use `prerender` in `react-router.config.ts` for
pages that can be generated ahead of time.

`ASSETS` is a reserved binding for web-app projects. Do not use it as a
KV/D1/R2 binding or application secret.

### Cost

Every document request invokes the Worker because the HTML is rendered on
demand. Client-side navigation after hydration does not request a new document;
it only calls `.data` endpoints for routes with server loaders. Use
`prerender` and response `Cache-Control` headers, or Cloudflare Cache Rules,
when Worker invocations matter.

### Secrets and boundaries

Route modules are bundled for both the server and the browser. Do not import
server-only modules or read secrets in modules that may reach the client.
Keep server-only code under `workers/`, a `.server/` module, or behind a
resource route. `VITE_*` variables are public and become part of the client
bundle. Declare server names with `cf-stack add secret NAME`; fill and seal
values with the [environment workflow](environment.md).

## Local development

```sh
cd my-app
npm install
npm run dev
```

The Cloudflare Vite plugin runs Worker code locally with emulated bindings.
Worker server changes reload automatically; Worker process memory may reset.
`web-app` also provides Vite HMR for React components. One command starts the
frontend and Worker.

`npm run check` runs generated tests, TypeScript checks and production builds.
`web-app` generates React Router route types before type checking. Generated CI
still requires `package-lock.json`. Other package managers can launch cf-stack,
but use npm to install generated project dependencies.

## Deployment and configuration

Use the normal [setup](setup.md) flow. `web-app` still needs the per-project R2
state bucket even when application resources are empty.
`npm run build` builds the Worker and, for `web-app`, the client assets.
Deployment uses that build output with `cf deploy --prebuilt --no-provision`.

The selected template is stored in `project.template` in resources.json.
Older manifests without this field remain worker projects. Changing the field
does not convert existing application files; automatic template switching or
upgrading is not supported. `add` preserves the template and user code.

## Migrating from 0.3.0

Version 0.4.0 removes the `backend`, `frontend` and `fullstack` templates in
favor of `worker` and `web-app`. Existing projects are not converted in place:

- A Hono API project maps to `worker`; its `src/app.ts` and `src/index.ts`
  layout is already the worker template.
- An SPA or SPA + Hono project has no direct upgrade path. Create a `web-app`
  project and move routes and server code manually. There is no in-place
  template conversion command.
