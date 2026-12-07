# Build a JSON API with Hono

Create a new Worker project and add a greeting endpoint. You will run the API
locally, check its JSON responses, and add a test. You do not need a Cloudflare
account or a GitHub account.

## Before you start

Install Node.js **22.23.0**, npm, and Git. This tutorial uses Node.js 22.23.0.
The CLI and generated project require `^22.23.0 || >=24.22.0`.

Check your tools:

```sh
node --version
npm --version
git --version
```

`node --version` should print `v22.23.0` for the tutorial version. You also need
an internet connection to download the CLI and project dependencies.

## 1. Create your project

In a directory where you keep projects, run:

```sh
npx cf-stack create
```

Answer the prompts as follows:

| Prompt                                                         | Answer                               |
| -------------------------------------------------------------- | ------------------------------------ |
| Project name?                                                  | `hello-api`                          |
| Project template?                                              | `worker`                             |
| GitHub repository visibility?                                  | Private                              |
| Which resources do you need?                                   | Leave all unselected and press Enter |
| Install project dependencies?                                  | No                                   |
| Set up Cloudflare/GitHub and perform the first deployment now? | No                                   |

The visibility choice is saved for future setup. It does not create a repository.
The command writes a new `hello-api` directory without provisioning cloud resources.

Install the dependencies yourself:

```sh
cd hello-api
npm install
```

The generated project includes:

- `src/app.ts` for Hono routes.
- `src/index.ts` for the Worker entry point.
- `resources.json` for managed resources.
- `test/worker.test.mjs` for the starter tests.

Keep the generated `/health` route. Deployment checks use its project and
revision fields.

## 2. Add a greeting route

Open `src/app.ts`. Insert this route immediately before `app.onError(...)`.
Keep the existing imports, `/health`, `/api/hello`, and error handler unchanged.

```ts
app.get("/api/greeting", (c) => {
  const name = c.req.query("name") ?? "reader";
  return c.json({ message: `Hello, ${name}!` });
});
```

Hono reads `name` from the query string and returns JSON. With no `name`, the
route greets `reader`. This endpoint does not store data.

## 3. Run and call the API

Start the local Worker:

```sh
npm run dev -- --port 5173
```

Leave this terminal running. The development server runs your code in a local
Workers runtime. No cloud login is required.

In a second terminal, run:

```sh
curl -sS http://localhost:5173/api/greeting
```

Expected JSON:

```json
{ "message": "Hello, reader!" }
```

Pass a name:

```sh
curl -sS "http://localhost:5173/api/greeting?name=Ada"
```

Expected JSON:

```json
{ "message": "Hello, Ada!" }
```

Check an unknown route:

```sh
curl -i http://localhost:5173/api/missing
```

Expect HTTP `404`, a JSON content type, and `{"error":"Not found"}`.
Check the existing health endpoint:

```sh
curl -sS http://localhost:5173/health
```

Expect `ok` to be `true`, a `projectId`, and a `revision`. Their values identify
your generated project and the running build.

## 4. Test your endpoint

Create `test/greeting.test.mjs` with this complete content:

```js
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = {
  CF_STACK_PROJECT_ID: "test-project",
  CF_STACK_REVISION: "test-revision",
};

test("greeting uses a default name or the supplied name", async () => {
  for (const [query, message] of [
    ["", "Hello, reader!"],
    ["?name=Ada", "Hello, Ada!"],
  ]) {
    const response = await worker.fetch(
      new Request(`https://example.com/api/greeting${query}`),
      env,
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/json/);
    assert.deepEqual(await response.json(), { message });
  }
});
```

In the project directory, run:

```sh
npm run check
```

Expect the starter tests and greeting test to pass, followed by successful type
checking and a production build. This command does not deploy.

Stop the development server with Ctrl+C.

## Continue your project

Your API now handles a query parameter, returns JSON, and has a response test.
The generated project runs without cf-stack installed.

- Add persistent data with the [D1 notes API project](d1-project.md).
- Try a page with server-side rendering in the [web app project](web-app-project.md).
- Choose another starting point in [projects](projects.md).
- When you want to deploy, follow [Cloudflare and GitHub setup](setup.md).
  Setup is a separate step that requires cloud accounts and authorization for
  remote changes.
