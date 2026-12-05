# Fullstack template

React + Vite provide a client-rendered SPA; Hono handles `/api/*`. Both deploy
to one Worker, using the same origin in development and production.
This is not an SSR framework: Server Components, Server Actions, framework
caching, file-based routes and authentication are not included.

```sh
npm run dev
```

One development server provides React Fast Refresh, automatic Worker reloads,
and locally emulated KV/D1/R2. Worker memory may reset on reload.

- `src/client/`: React browser code; `App.tsx` calls `/api/hello`.
- `src/app.ts`: Hono API and `/health`; access bindings through `c.env`.
- `src/index.ts`: Worker export, SPA fallback and scheduled handler.
- `index.html`: Vite's client entry.

Client styling is shared with the frontend template: `main.tsx` imports
`src/client/style.css`, and Vite bundles the self-hosted Inter and JetBrains
Mono fonts with light and dark color schemes. No CSS framework is included.

`cloudflare.config.ts` sends `/health`, `/api` and `/api/*` to the Worker first.
Do not remove these rules: the SPA must not shadow health checks or API 404s.
`ASSETS` is reserved for the static asset binding.

Keep secrets and resource access on the server. `VITE_*` variables are public
and bundled into browser code. Do not import server modules from client code.
Server values are declared in `resources.json` and committed only as encrypted
`.env.age`; follow the README environment flow.
Use relative API paths; no CORS configuration or second backend service is
needed for the included same-origin setup.

Deploy, migrations, state and destructive-change guards use the shared
infrastructure documented in README.md.
