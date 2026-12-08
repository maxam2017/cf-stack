# How it works

A cf-stack project is a standalone application repository. cf-stack creates the
repository files and helps configure them. Your application does not call
cf-stack at runtime, and its build and deployment scripts do not require the CLI.

## One resource declaration, separate responsibilities

`resources.json` records the project identity, resource names, bindings, secret
names, and Cron expressions. A binding is the name your Worker uses to access a
resource, such as `env.DB`. It is not the resource's Cloudflare name.

Each tool owns a different part of the project:

| Tool or file                    | Owns                                                                    |
| ------------------------------- | ----------------------------------------------------------------------- |
| cf-stack                        | Local project creation, resource declaration edits, and resumable setup |
| Terraform                       | Provisioning application KV namespaces, D1 databases, and R2 buckets    |
| `cloudflare.config.ts` and `cf` | Worker configuration, local emulation, builds, and publishing           |
| GitHub Actions                  | The production sequence and its credentials                             |
| `.env` and `.env.age`           | Local application values and their encrypted Git representation         |
| Your application code           | Routes, validation, authorization, and application behavior             |

`cf-stack add` updates local configuration. It does not provision cloud resources
or write your application logic. Custom `.tf` files remain yours; cf-stack does
not rewrite them.

Durable Object bindings and SQLite class exports follow the Worker deployment
lifecycle, not Terraform provisioning. You must implement and export the class.
Cron declarations configure scheduled invocations; your Worker supplies the handler.

## Local development is not production

`npm run dev` starts the Worker locally with emulated bindings through the
Cloudflare Vite plugin. The `web-app` template also provides React hot updates.
Local data is separate from production data. Local success does not verify cloud
permissions, production migrations, or account limits.

The `worker` template uses Hono for JSON routes. The `web-app` template renders
React Router pages on the Worker and hydrates them in the browser. Its `/health`
and `/api/*` routes remain JSON routes. `ASSETS` is reserved for static assets.

## Setup establishes cloud ownership

Cloud setup creates an owned GitHub repository, its production environment,
and project credentials. The repository description `cf-stack-<project UUID>`
identifies ownership. Setup does not adopt a foreign repository or same-named
cloud resources.

Each project gets a private R2 Terraform state bucket. Terraform state maps
declared resources to cloud resources. The bucket and its credentials are created
outside the application's Terraform state so the backend can exist before
Terraform runs.

Setup records nonsecret ownership and completion metadata in the ignored
`.cf-stack/setup.json`. The record supports retries; it is not a secret backup.
Setup retains resources after failures rather than deleting data.

`--yes` authorizes remote setup. `--deploy` separately authorizes the first
commit and push, waits for deployment, and verifies the revision at `/health`.
See [Cloud setup](setup.md) for the complete permission and recovery contract.

## GitHub Actions deploys production

After setup, pushes to `main` run the generated deployment workflow. The workflow
checks and builds the project, plans and applies Terraform, applies D1 migrations,
publishes the Worker, and verifies its health and revision.
Production publishing uses `--no-provision` so `cf` does not create resources
that Terraform owns.

Terraform delete and replace operations have a destructive-change guard.
That guard does not inspect SQL. D1 migrations need separate review and must
remain compatible with the running Worker.

Setup and Deploy share a [production guard](production-guard.md) so credential
rotation and deployment do not overlap. Direct production writes outside these
workflows are not covered.

## Application values have a separate lifecycle

`.env` holds local values and stays out of Git. `npm run env:seal` encrypts
the values into `.env.age`, which you commit with its metadata and recipients.
The production `AGE_KEY` secret lets CI decrypt those values.
Back up your private age identity separately.

`VITE_*` values are public and can enter browser bundles. Server-only secrets
must stay out of browser code. Encryption in Git does not make a browser value
private. See [Environment and secrets](environment.md).

## Boundaries

The supported model is local development and one production environment using
a personal GitHub account. New projects include optional, manually configured
[staging](staging.md) on a separate Worker and optional
[PR Previews](preview.md) on its staging Worker. There is no automatic billing
setup, resource deletion command, or in-place template upgrade.
Setup creates resources rather than importing existing ones.
The web-app template is server-rendered, not a client-rendered SPA.

## Next steps

[Choose a project](projects.md) to build, read the [template reference](templates.md)
for file locations, or follow [Cloud setup](setup.md) when you are ready to deploy.
