# Web app template

React Router v8 renders pages on the server and hydrates them in the browser.
The Worker entry is `workers/app.ts`; routes live in `app/routes.ts`.
`app/routes/health.ts` and the `api` / `api/*` routes return JSON and never fall
through to HTML. `/health` keeps its no-store project/revision response for
deployment verification.

```sh
npm run dev
```

`cf dev` runs Vite with the Cloudflare Vite plugin, so pages, loaders and
bindings execute in the local Workers runtime. `react-router.config.ts` enables
SSR; do not switch to SPA mode because the Cloudflare Vite plugin does not
support it.

Bindings are available inside loaders and actions through
`context.get(cloudflareContext).env` (see `app/context.ts`). Keep server-only
code out of modules that are also imported by components: route modules are
included in both the server and client bundles. `VITE_*` values are public.

## Routing and data

- `loader` runs on the Worker for document requests and client navigations.
- `clientLoader` runs only in the browser when a route should not call the Worker.
- Resource routes export `loader`/`action` without a component and return a
  `Response`; use them for JSON endpoints.
- Static assets are served before the Worker. `notFoundHandling` is `none`, so
  unmatched paths reach React Router instead of a SPA fallback.

## Cost

Every document request runs the Worker. Use `prerender` in
`react-router.config.ts` for static pages and `Cache-Control` for reusable
loader responses when Worker invocations matter.

Authentication, request validation, an ORM and OpenAPI generation are not
preconfigured. Add and review these according to your application's requirements.
