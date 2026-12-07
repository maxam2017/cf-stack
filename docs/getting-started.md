# Quick start

Create a Worker and receive a JSON response on your computer. You do not need
a Cloudflare account, a GitHub account, or Terraform for this local example.
For a larger application, [choose a project tutorial](projects.md).

## Prerequisites

Use macOS or Linux with npm and Git. Use Node.js 22.23 or later within the
22.x release line, or Node.js 24.22 or later. Prefer a supported LTS release.
The package declares `^22.23.0 || >=24.22.0`.

## Create the project

Run this command in the directory where you keep projects:

```sh
npx cf-stack create my-service --template worker --non-interactive
cd my-service
npm install
```

The command creates `my-service` with a Hono API and local development scripts.
`--non-interactive` skips the remote setup offer. It does not create a cloud
resource or a GitHub repository.

The command tabs also show pnpm, modern Yarn with `dlx`, and Bun launchers.
Use `npm install` inside the generated project regardless of the launcher.
Setup and CI require the resulting `package-lock.json`.

## Start the Worker

```sh
npm run dev
```

Keep this terminal running. Open the local URL printed by the development
server, then visit `/api/hello`. You should receive:

```json
{ "message": "Hello from Hono." }
```

Visit `/health` to see JSON with `ok: true`, `projectId`, and `revision`.
Local revision values are development metadata, not proof of a production deployment.

## Make a change

In `src/app.ts`, change `Hello from Hono.` to `Hello from my service.`.
Save the file and request `/api/hello` again. The response contains your new message.

In `test/worker.test.mjs`, update the expected `message` from `Hello from Hono.`
to `Hello from my service.` too. The test checks the response you just changed.

Stop the development server with Ctrl+C, then verify the project:

```sh
npm run check
```

The command runs tests, TypeScript checks, and a production build. You now have
a local Worker that builds without cf-stack installed.

## Optional cloud setup

You can stop here and keep developing locally.
When you want production deployment, follow [Cloud setup](setup.md) for
Terraform `>=1.10, <2`, account prerequisites, permissions, and cost considerations.
You need a personal GitHub account, a Cloudflare account with R2 enabled,
and a workers.dev subdomain.

Inside the generated project, authenticate with:

```sh
gh auth login --scopes workflow
npx cf auth login --use-keyring
```

Complete the browser approvals. `--use-keyring` stores the cf login in your
system keychain. An existing Wrangler login is not reused.
If setup reports missing account-token creation permissions, use the
[manual Account API token fallback](setup.md#manual-token-fallback).
Try OAuth before creating a token manually.

Preview your chosen account and repository without cloud access or changes:

```sh
npx cf-stack setup --account <32-hex-account-id> \
	--repo <your-login/my-service> --dry-run --json
```

The preview is not a permission check. Follow [Cloud setup](setup.md) before
authorizing remote changes with `--yes`. Add `--deploy` only when you also
intend to authorize the initial commit, push, and verified deployment.

## Next steps

- Build a [Worker API](worker-project.md), a [web app](web-app-project.md), or a [D1 API](d1-project.md).
- Understand the ownership boundaries in [How it works](how-it-works.md).
- Continue with the [advanced deployment and secrets walkthrough](tutorial.md) when you need production.
