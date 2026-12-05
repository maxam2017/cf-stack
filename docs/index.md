# Small project. Complete stack.

**cf-stack** gets a native TypeScript Worker from an empty directory to a
Terraform-backed, GitHub-deployed service—without making your application
depend on a scaffolding framework.

```sh
npx cf-stack create
```

Choose private/public visibility, KV, D1, application R2 and Cron interactively.
Generate the project first; decide afterwards whether to configure cloud
resources and perform the first deployment.

## Clear ownership

| Component | Responsibility |
| --- | --- |
| `resources.json` | Resource names, types, Worker bindings, Cron |
| Terraform | Application KV, D1 and R2 resources |
| `cf` | OAuth bootstrap, local development, Worker deployment |
| GitHub Actions | Main checks, plan/apply, migrations, deployment, health check |
| cf-stack | Create, add resources, resumable initial setup |

Each project has a private R2 state bucket and its own credentials. The bucket
is bootstrapped outside the application's Terraform state.

## Designed for humans and agents

Use the wizard, or pass complete parameters with `--non-interactive --json`.
Preview before approval; resume failures instead of rebuilding data.

- [Quick start](getting-started.md)
- [Agent operating contract](agents.md)
- [Security and cost boundaries](security.md)

## V1 boundaries

Native TypeScript Worker. Local + production. Personal GitHub account.
New resources only. No existing-resource adoption, staging, PR previews,
automatic account billing, resource deletion command or template upgrades.

> Pre-release: local compilation and simulated integration tests are not proof
> of live Cloudflare/GitHub compatibility. Complete the credentialed
> [release checklist](release.md) before relying on production automation.
