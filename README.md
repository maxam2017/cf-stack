# cf-stack

English · [繁體中文](README.zh-TW.md)

[npm](https://www.npmjs.com/package/cf-stack) · [Documentation](https://maxam2017.github.io/cf-stack/)

A CLI for creating TypeScript Cloudflare Workers projects with Terraform
and GitHub Actions.

## Templates

| Template           | Stack                                          |
| ------------------ | ---------------------------------------------- |
| `worker` (default) | Hono + TypeScript JSON API                     |
| `web-app`          | React Router v8 SSR + Vite + React on a Worker |

```sh
npx cf-stack create my-app --template web-app
```

`worker` exposes `/health` and Hono routes. `web-app` renders pages on the
Worker with React Router and keeps `/health` and `/api/*` as JSON resource
routes. One `npm run dev` starts the local Worker; `web-app` also provides
React HMR. See [template documentation](https://maxam2017.github.io/cf-stack/templates.html).

```sh
npx cf-stack create
```

Other package managers:

```sh
pnpm dlx cf-stack create
yarn dlx cf-stack create
bunx cf-stack create
```

The Yarn examples require modern Yarn with `dlx` support.
Generated projects use npm for dependency installation and CI; run
`npm install` to create the required `package-lock.json`.
After creating a project, use `cf-stack add` to add resources and
`cf-stack setup` to configure cloud resources.

Install with npm or run with `npx`. See the
[documentation](https://maxam2017.github.io/cf-stack/).
To run from a source checkout:

```sh
npm install
npm run build
node bin/cf-stack.js create my-service
# Or npm link, then use cf-stack.
```

## Generated project

- TypeScript Worker with a `/health` endpoint, local development and production.
- Optional KV, D1, application R2, Durable Object bindings and Cron in
  `resources.json`.
- Code bindings (`env.DB`) with conflict validation. KV, D1 and R2 physical
  names use the stable `{project}-{type}-{6-hex}` pattern.
- Durable Object SQLite class exports use the Worker deployment lifecycle, not
  Terraform provisioning.
- Terraform provisioning, private per-project R2 state, lockfile backend.
- `cf` bootstrap, version-pinned development and deployment.
- GitHub production environment secrets, main-only automatic deployment.
- Optional [staging](docs/staging.md) and [PR Preview](docs/preview.md) for
  reviewing changes on a Worker separate from production.
- One `.env` for local values; public `VITE_*` values and server-only secrets
  are committed as age-encrypted `.env.age` and restored with a backed-up key.
- Shared queued production guard so credential rotation and Deploy never overlap.
- Automatic D1 migrations, destructive Terraform plan guard, revision smoke test.
- Resumable setup with nonsecret ownership/progress metadata.
- Bootstrap via an explicit Account API token or a qualifying cf OAuth login.
- Generated projects can be developed and deployed without cf-stack installed.

`create` writes local files, then offers remote setup. `add` always edits locally.
`setup --yes` opts into remote changes; `--deploy` separately permits the initial
commit/push and waits for actual deployment success.

## Agents

```sh
node bin/cf-stack.js --help --json
node bin/cf-stack.js create my-service --resource d1:DB \
  --non-interactive --json --dry-run
```

Use `--non-interactive` to disable prompts, `--json` for structured results
and error codes, and `--dry-run` to preview operations without changes.
Setup requires explicit authorization for remote operations and records
progress for retries. Secret values are not returned in results.
See [agent documentation](docs/agents.md).

## Develop

Node 22.23+ / supported newer LTS, npm, Git. Generated deployment also needs
Terraform >=1.10 <2, gh, an initialized Cloudflare account and a GitHub account
that can create repositories, environments and Actions secrets.

```sh
npm run lint
npm run format:check
npm run typecheck
npm run security:policy
# Full security scan requires the pinned Semgrep tool; see docs/security.md.
npm run security:check
npm test
npm run test:template
npm run test:package
npm run check
npm run docs:dev
npm run docs:build
npm pack --dry-run
```

### Code maintenance

- ESLint checks JavaScript and TypeScript; Prettier owns formatting. Run
  `npm run format` before review. `npm run check` enforces both in CI.
- All CLI implementation is strict TypeScript in `src/*.mts`, compiled to
  `dist/*.mjs`. There is no separate `typed/` directory or JavaScript re-export
  layer. `bin/cf-stack.js` only loads the compiled entry point. Edit the TypeScript
  sources, not their ignored generated outputs. `npm install` /
  `npm ci`, tests, checks and packing build them automatically.
- Runtime tests and development scripts import `dist/`; compile-only type tests
  import `src/`. The npm package ships compiled output, not TypeScript sources.
- Shared contracts cover manifests, CLI envelopes, setup options, journals,
  token ownership, environment reports and production leases. Compile-only
  regression tests in `test/types/` prevent accidentally weakening these contracts.
- Generated projects receive compiled standalone manifest and environment modules,
  never TypeScript sources or imports back into cf-stack. Tests, development
  tooling and standalone template scripts intentionally use Node JavaScript;
  application templates already use TypeScript.
- Comments should explain intent, invariants, ownership, secret handling and
  recovery tradeoffs—not narrate obvious statements. Document important function
  contracts and keep comments updated with behavior.
- Keep mechanical formatting separate from behavioral changes when reviewing.
  External JSON still needs runtime validation; static types are not validation.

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

[Quick start](docs/getting-started.md) · [Projects](docs/projects.md) ·
[Deploy with secrets](docs/tutorial.md) ·
[CLI](docs/cli.md) · [Security](docs/security.md) ·
[Recovery](docs/troubleshooting.md)
