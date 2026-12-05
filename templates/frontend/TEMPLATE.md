# Frontend template

React and Vite build a client-rendered SPA served by Workers Static Assets.
`src/client/main.tsx` mounts `src/client/App.tsx`. No SSR or file-based router is
included; add client-side routing if needed.

`src/client/main.tsx` imports `src/client/style.css`, so Vite processes plain
CSS and fingerprints the self-hosted Inter and JetBrains Mono font files. The
sample theme follows the documentation palette with light and dark color
schemes. No Tailwind, CSS-in-JS or component library is configured.

```sh
npm run dev
```

One local server provides React Fast Refresh and the Worker runtime. Worker
changes reload automatically. `npm run build` builds both the client and Worker.

`cloudflare.config.ts` configures SPA fallback, with `/health`, `/api` and
`/api/*` routed to the Worker first. Keep these rules: health checks must return
deployment identity, and missing API routes must return JSON 404, not SPA HTML.
`ASSETS` is reserved for the static asset binding. A state R2 bucket is still
required by setup even if there are no application resources.

Only the Worker can access KV/D1/R2 and secrets. Never put secrets in client
source or `VITE_*` variables: those variables become public browser code.
Server values are declared in `resources.json` and committed only as encrypted
`.env.age`; follow the README environment flow.
Use the fullstack template for an example Hono API. Authentication is not
preconfigured.
