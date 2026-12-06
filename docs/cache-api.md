# Cache API tutorials

The Workers Cache API stores HTTP responses near the data center handling a
request. It is useful for repeatable public GET responses, but it is not a
global cache, durable database, or substitute for KV/D1. Each location has its
own cache, and entries can be evicted.

These examples use the generated Hono Worker template. Run commands from the
project directory.

## Tutorial 1: cache a public JSON endpoint

### Step 1: create a project

Run the interactive wizard:

```sh
npx cf-stack create
```

Choose `cache-demo` as the project name, `worker` as the template, and `Private`
for repository visibility. Select no extra resources. Accept dependency
installation, then decline Cloudflare setup and deployment.

<details>
<summary>Use a direct command instead</summary>

```sh
npx cf-stack create cache-demo --non-interactive --json --install
cd cache-demo
```

</details>

Expected result: a Worker project with dependencies installed, `src/index.ts`,
and a local `dev` script. No Cloudflare account or deployment is needed.

```sh
cd cache-demo
```

### Step 2: add a cache-aside route

Replace `src/index.ts` with:

```ts
import { Hono } from "hono";

type Env = { CACHE_TTL?: string };
const app = new Hono<{ Bindings: Env }>();

app.get("/api/catalog", async (c) => {
  const cache = caches.default;
  const key = new Request(new URL(c.req.url).toString(), { method: "GET" });
  const cached = await cache.match(key);
  if (cached) {
    const response = new Response(cached.body, cached);
    response.headers.set("X-Cache", "HIT");
    return response;
  }

  const response = Response.json(
    { items: ["notebook", "pen"], generatedAt: new Date().toISOString() },
    { headers: { "Cache-Control": `public, max-age=${Number(c.env.CACHE_TTL ?? 60)}` } },
  );
  await cache.put(key, response.clone());
  response.headers.set("X-Cache", "MISS");
  return response;
});

export default app;
```

The cache key is the complete URL. Keep query parameters in the key when they
change the response. Do not use this route for user-specific or authenticated
data.

### Step 3: run locally

```sh
npm run dev
```

Request `http://localhost:8787/api/catalog` twice. Both responses contain an
`items` array. The first is marked `X-Cache: MISS`; the second may be `HIT`.
Local emulation is useful for checking the code, but does not model cache
distribution across production locations.

### Step 4: choose an invalidation strategy

Short `max-age` values allow stale entries to expire naturally. For a known
object URL, delete its key after a successful update:

```ts
await caches.default.delete(new Request("https://example.com/api/catalog"));
```

Only delete keys that your application owns. A cached response is not a source
of truth; load the authoritative data from D1 or another origin on a miss.

## Tutorial 2: cache an origin response safely

Use this pattern for public assets or public API responses whose origin is
expensive. Replace the origin URL with your own endpoint.

```ts
async function cachedOrigin(request: Request): Promise<Response> {
  const key = new Request("https://cache-key.example/products", { method: "GET" });
  const cached = await caches.default.match(key);
  if (cached) return new Response(cached.body, cached);

  const origin = await fetch("https://api.example.com/products");
  if (!origin.ok || origin.headers.has("Set-Cookie")) return origin;

  const response = new Response(origin.body, origin);
  response.headers.set("Cache-Control", "public, max-age=120");
  await caches.default.put(key, response.clone());
  return response;
}
```

Use a deliberate cache key. Include every parameter that affects the result,
and do not forward cookies or authorization headers into a shared cache key.
Cache only successful, public responses that are safe to serve to every caller.

## When to use something else

- Use D1 for durable relational records and authoritative state.
- Use KV for globally addressable key/value data with persistence.
- Use R2 for object storage.
- Use a Durable Object when requests need a single coordination point or
  strongly consistent per-object state.
- Use Cache API for disposable HTTP response acceleration.

For a Durable Object binding, see [resource configuration](resources.md).
Cache API usage is application code, not a managed `resources.json` resource.
