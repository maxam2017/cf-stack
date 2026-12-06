# cf-stack documentation

cf-stack is a CLI for creating TypeScript Cloudflare Workers projects.
Generated projects use Terraform to manage resources and GitHub Actions to
deploy. They can be developed and deployed without cf-stack installed.

```sh
npx cf-stack create
```

The interactive setup asks for repository visibility and optional KV, D1, R2,
Durable Object bindings and Cron resources. It supports worker (Hono) and web-app (React Router with
server-side rendering) [templates](templates.md).
`create` generates local files before offering remote
setup and deployment. `add` modifies local files only.

## Project components

| Component        | Responsibility                                                |
| ---------------- | ------------------------------------------------------------- |
| `resources.json` | Resource names, Worker bindings, secrets, Cron                |
| Terraform        | Application KV, D1 and R2 resources                           |
| `.env.age`       | Age-encrypted public and server values                        |
| `cf`             | bootstrap, local development, Worker deployment               |
| GitHub Actions   | Main checks, plan/apply, migrations, deployment, health check |
| cf-stack         | Create, add resources, resumable initial setup                |

Each project has a private R2 state bucket and its own credentials. The bucket
is bootstrapped outside the application's Terraform state.

## CLI usage

Run commands interactively, or supply all required parameters with
`--non-interactive`. Use `--json` for structured output and `--dry-run` to
preview changes without modifying local files or remote resources.
Setup records completed steps so it can resume after a failure.

- [Quick start](getting-started.md)
- [End-to-end tutorial](tutorial.md)
- [Cache API tutorials](cache-api.md)
- [Environment and secrets](environment.md)
- [Agent operating contract](agents.md)
- [Security and costs](security.md)

## Supported configurations

Projects support local development and a single production environment using
a personal GitHub account. Setup creates new resources; it does not adopt
existing resources.

The web-app template renders pages on the Worker with React Router v8 and
hydrates them in the browser; there is no client-rendered SPA template.
Staging environments, PR previews, automatic billing setup, resource deletion
commands and in-place template upgrades are not supported.

## Verification status

Setup and deployment have been verified with a live Cloudflare account and
public and private GitHub repositories. Cron triggers, remote D1 migrations
and concurrent Terraform R2 backend locking still require live verification.
See the [release checklist](release.md) for the remaining checks.
