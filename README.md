# cf-stack

Interactive, agent-friendly Cloudflare Workers projects with Terraform and
GitHub Actions. **Unofficial; not affiliated with Cloudflare.**

```sh
npx cf-stack create
npx cf-stack add d1 --binding DB
npx cf-stack setup
```

Published on npm. The documentation site is not deployed yet; these docs are
the current reference. From this checkout you can also run:

```sh
npm install
node bin/cf-stack.js create my-service
# Or npm link, then use cf-stack.
```

## What you get

- Native TypeScript Worker and `/health`, local development and production.
- Optional KV, D1, application R2 and Cron via a shared `resources.json`.
- Clear code bindings (`env.DB`) with inline conflict validation; separate,
  stable `{project}-{type}-{6-hex}` physical resource names.
- Terraform provisioning, private per-project R2 state, lockfile backend.
- `cf` bootstrap, version-pinned development and deployment.
- GitHub production environment secrets, main-only automatic deployment.
- Shared queued production guard so credential rotation and Deploy never overlap.
- Automatic D1 migrations, destructive Terraform plan guard, revision smoke test.
- Resumable setup with nonsecret ownership/progress metadata.
- Bootstrap via an explicit Account API token or a qualifying cf OAuth login.
- Independent generated repos: no generator dependency at deploy time.

`create` writes local files, then offers remote setup. `add` always edits locally.
`setup --yes` opts into remote changes; `--deploy` separately permits the initial
commit/push and waits for actual deployment success.

## Agents

```sh
node bin/cf-stack.js --help --json
node bin/cf-stack.js create my-service --resource d1:DB \
  --non-interactive --json --dry-run
```

Explicit inputs, offline preview, structured JSON, stable error codes, bounded
operations, scope approval and recovery instructions. No secret values in
arguments or results. See [agent documentation](docs/agents.md).

## Develop

Node 22.23+ / supported newer LTS, npm, Git. Generated deployment also needs
Terraform >=1.10 <2, gh, an initialized Cloudflare account and a GitHub account
that can create repositories, environments and Actions secrets.

```sh
npm test
npm run test:template
npm run test:package
npm run check
npm run docs:dev
npm run docs:build
npm pack --dry-run
```

Local docs: http://127.0.0.1:4173/cf-stack/

## Before production use

An end-to-end setup has been verified against a private GitHub repository and a
live Cloudflare account, including deployment, `/health`, environment secrets
and repository metadata. Cron triggers, D1 migrations and concurrent R2 backend
lock contention still need credentialed verification; local mocks do not prove
them. Read the [release checklist](docs/release.md).

Deployment tokens may affect other projects in the account. R2's free allowance
is not a spending cap. Setup does not enable billing or change plans.
Never disable locks, publish state, or auto-delete data to recover a failure.

[Quick start](docs/getting-started.md) · [CLI](docs/cli.md) ·
[Security](docs/security.md) · [Recovery](docs/troubleshooting.md)
