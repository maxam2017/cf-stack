# Worker template

The entry point is `src/index.ts`. `/health` returns the project ID and revision
for deployment verification. Keep this endpoint and its no-store response.

`npm run dev` starts the local Workers runtime and reloads changed server code.
Process-local memory may reset on reload. Cron schedules live in resources.json;
implement scheduled work in the exported `scheduled` handler.

Use `add` for KV, D1 or R2. Review permissions and rerun setup before pushing a
new service category. This template does not include a router or frontend.

Server names are declared in `resources.json`; values live in the local `.env`
and are committed only as `.env.age`. Follow the README environment flow and
never commit plaintext. `VITE_*` values are public and not available in Worker
code.
