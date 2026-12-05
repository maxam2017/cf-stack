# Backend template

Hono handles routing and middleware. `src/app.ts` defines `/health` and the
example `GET /api/hello`; `src/index.ts` exports the Worker and scheduled handler.
Keep `/health` and its project/revision response for deployment verification.

```sh
npm run dev
```

The Cloudflare Vite plugin runs the API in the local Workers runtime and reloads
changed server code. Process-local memory may reset on reload.
Bindings are available as `c.env.DB`, `c.env.CACHE`, etc., after adding resources.
Server secrets become `c.env.API_KEY` after `cf-stack add secret API_KEY` and the
encrypted environment workflow in README.md. `npm test` exercises the Hono
routes without cloud access.

Authentication, request validation, an ORM and OpenAPI generation are not
preconfigured. Add and review these according to your API's requirements.
