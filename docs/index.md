# cf-stack documentation

Create a TypeScript Cloudflare Workers project with local development,
Terraform resources, and GitHub Actions deployment. Generated projects run
without cf-stack installed.

## Start here

| Your goal                        | Read                              |
| -------------------------------- | --------------------------------- |
| Choose something to build        | [Project tutorials](projects.md)  |
| Run your first Worker locally    | [Quick start](getting-started.md) |
| Understand the generated project | [How it works](how-it-works.md)   |

The project tutorials start with a new directory. Choose a
[Worker API](worker-project.md), a [React web app](web-app-project.md),
a [D1 database API](d1-project.md), or a [Cache API project](cache-api.md).
No cloud setup is required to start developing locally.

## Guides by task

- Configure deployment with [Cloud setup](setup.md).
- Follow the [advanced deployment and secrets walkthrough](tutorial.md) for CI, secrets, and recovery.
- Manage values with [Environment and secrets](environment.md).
- Add bindings with [Resources](resources.md).

For lookup, use the [CLI reference](cli.md) and [template reference](templates.md).
For operations, read [Security and costs](security.md),
[Troubleshooting and recovery](troubleshooting.md), and the
[production guard](production-guard.md).
Agents should read the [agent operating contract](agents.md).

## Project components

| Component        | Responsibility                                                         |
| ---------------- | ---------------------------------------------------------------------- |
| `resources.json` | Resource names, Worker bindings, secret names, and Cron                |
| Terraform        | Application KV, D1, and R2 resources                                   |
| `.env.age`       | Encrypted application values committed to Git                          |
| `cf`             | Local development, builds, and Worker deployment                       |
| GitHub Actions   | Checks, Terraform, migrations, deployment, and health verification     |
| cf-stack         | Project creation, local configuration edits, and resumable cloud setup |

See [How it works](how-it-works.md) for ownership boundaries and the deployment sequence.

## CLI usage

```sh
npx cf-stack create my-service --template worker --non-interactive
```

This command writes local files without cloud setup. Interactive `create` offers
cloud setup after creating the files. `add` only edits local configuration.
Use `--dry-run` to preview changes and `--json` for structured output.
Remote setup requires `--yes`; the initial commit, push, and deployment require
the separate `--deploy` option.

## Supported configurations

Projects support local development, one production environment with a personal
GitHub account, and optional [staging](staging.md) on a separate Worker.
Setup creates owned production resources rather than adopting existing ones.
The `worker` template is a Hono JSON API. The `web-app` template uses React Router
v8 server-side rendering, not a client-rendered SPA.

New projects can enable [PR Previews](preview.md) after deploying staging.
Automatic billing setup, standalone resource deletion
commands, and in-place template upgrades are not supported.
See the [release checklist](release.md) for verification limits, including
Cron triggers, remote D1 migrations, and concurrent R2 backend locking.

## Next steps

[Choose a project](projects.md), or [run the minimal local example](getting-started.md).
