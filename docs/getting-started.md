# Quick start

For a complete project walkthrough, including secrets, CI and recovery, see
the [end-to-end tutorial](tutorial.md).

## Prerequisites

- macOS or Linux; Node.js **22.23+**, or a supported newer LTS.
- Terraform **>=1.10, <2**; templates pin CI to 1.17.3.
- Git and GitHub CLI (`gh`), authenticated for repository/workflow creation.
- Cloudflare account with R2 already enabled and a workers.dev subdomain.
- Cloudflare account with an Account API token holding Account API Tokens: Edit,
  or a cf OAuth login that can mint Account API tokens.
- GitHub account with permission to create repositories, environments and
  Actions secrets. Setup verifies this when writing secrets; it never falls
  back to repository secrets or makes a private project public.

## Create locally

```sh
npx cf-stack create
```

The wizard offers worker, backend (Hono), frontend (React + Vite) and fullstack
(React + Hono) templates. To choose explicitly, pass e.g. `--template fullstack`.
See [project templates](templates.md) for their entry points and routing.

Use the tabs on each command block to view pnpm, Yarn or Bun launcher commands.
Yarn examples use modern Yarn (`yarn dlx`), not Yarn Classic.
Generated projects still require `npm install`: setup and CI depend on
`package-lock.json`. The selector leaves npm installation and registry
maintenance commands unchanged.

Or use an explicit, non-interactive request:

```sh
npx cf-stack create my-service \
  --visibility private \
  --resource d1:DB --resource kv:CACHE \
  --non-interactive --json
cd my-service
npm install
npm run dev
```

To run from a source checkout, use
`node /path/to/cf-stack/bin/cf-stack.js` or `npm link`.

## Authenticate locally

Inside the generated project:

```sh
gh auth login --scopes workflow
npx cf auth login --use-keyring
```

Complete the browser authorization, then continue to setup below.
`--use-keyring` stores the cf login in your system keychain.
An existing Wrangler login is not reused.

If setup reports missing account-token creation permissions, see
[Cloudflare authorization](setup.md) for the manual Account API token fallback.
You do not need to create a token manually before trying OAuth.

## Preview and set up

```sh
npx cf-stack setup --account <32-hex-account-id> \
  --repo <your-login/my-service> --dry-run --json

npx cf-stack setup --account <32-hex-account-id> \
  --repo <your-login/my-service> --yes --deploy
```

`--yes` authorizes the displayed remote setup. `--deploy` separately authorizes
the initial commit/push and waiting for a verified deployment.

For an already committed repo, setup refuses to auto-commit dirty changes.
Review and commit changes yourself before using `--deploy`.

## Add a resource

```sh
npx cf-stack add r2 --binding FILES
git diff
npm run check
```

If adding a new service category, rerun setup to update the deployment token
before pushing. After setup, main pushes deploy automatically.

## Add a secret

```sh
npx cf-stack env init
npx cf-stack add secret API_KEY
npx cf-stack env set API_KEY
npm run env:seal
git add .env.age .env.age.meta.json .env.recipients .env.example resources.json
```

`env init` also creates your private age identity; back it up. `.env` stays
local, `.env.age` is committed ciphertext, and `VITE_*` values are public.
For CI, run `npx cf-stack env ci-key --yes` and reseal. See
[Environment and secrets](environment.md).
