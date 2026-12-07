# Cloud setup

## What setup does

1. Checks pinned cf, Terraform, personal GitHub account and permissions.
2. Creates an owned repository whose description is `cf-stack-<project UUID>`.
   Existing main branches then acquire a production coordination guard.
3. Configures production to allow only main, preserving existing protection rules.
4. Creates a private Standard state bucket with a stable project-unique name.
5. Creates per-project state/deployment tokens using the bootstrap credential.
6. Verifies R2 read/write and conditional-create behavior.
7. Writes environment secrets through gh stdin and nonsecret environment variables.
8. Only with `--deploy`: initializes an initial commit if needed, pushes main,
   waits for the workflow, verifies project identity/revision at `/health`, then
   sets the verified URL as the repository website.

State bucket, Workers subdomain and API token provisioning are bootstrap
concerns, outside the application's self-referential Terraform state.

Cron triggers count against account plan limits. Workers Free allows five cron
triggers per account; a project whose `resources.json` adds more will publish
the Worker but fail the trigger update. Remove entries from `crons` or upgrade
the plan, then rerun setup. Existing resources and credentials are retained.

## Authorization

Start with cf OAuth:

```sh
npx cf auth login --use-keyring
```

Complete the browser authorization, then run setup. This path has been verified
in a live setup. `--use-keyring` controls credential storage, not permissions.

If setup reports missing account-token creation permissions, inspect the grant
with `npx cf auth whoami --json`; setup needs `account_api_tokens:create`.
If the grant lacks that permission, use a manual bootstrap token instead.

### Manual token fallback

Creating Account API tokens requires **Account API Tokens: Edit**.
To provide an explicit bootstrap token:

1. In **Manage account → Account API tokens**, create an Account API token with:
   - Account API Tokens: Edit
   - Account Settings: Read
   - Workers Scripts: Edit
   - Workers KV Storage: Edit (projects with KV)
   - D1: Edit (projects with D1)
   - Workers R2 Storage: Edit (state bucket and projects with R2)
   - Workers R2 Storage Bucket Item: Edit (all buckets; the state credential)
2. Export it for setup only: `export CF_STACK_BOOTSTRAP_TOKEN=...`.
   `CLOUDFLARE_API_TOKEN` is accepted as a fallback. Never pass secrets as flags.
3. Add an expiry or IP restriction where practical. Setup passes the value only
   to cf subprocesses and never writes or returns it.

A Global API key is refused. The bootstrap credential cannot grant permissions
it does not hold, so a missing child permission fails with `MISSING_PERMISSION`.
Explicit `CF_STACK_BOOTSTRAP_TOKEN` or `CLOUDFLARE_API_TOKEN` values take precedence
over OAuth; unset them if you intend to use the cf login instead.

Revoke the bootstrap token after setup if you do not need it for later
`cf-stack add` + setup credential rotations.

## GitHub

Use `gh auth login --scopes workflow`. The identity must own the target personal repository.
Its authentication needs repository creation/settings, Actions secrets, and
workflow push access. With HTTPS pushes, configure `gh auth setup-git` yourself
if your normal Git credential helper is not already configured.

Repository visibility is not used to infer plan support. Setup writes and
verifies environment secrets against the actual repository. If GitHub rejects
them (for example a plan/visibility limit) setup stops with
`ENVIRONMENT_UNAVAILABLE` before Cloudflare resources are provisioned. It never
makes a private repository public or falls back to repository secrets.

The description marker is intentional: do not remove it while setup may need
to resume. Setup accepts the historical `cf-stack:<project UUID>` description
and the `cf-stack-<project UUID>` topic, then normalizes ownership back to the
description. After the first verified deployment the workers.dev URL is stored
in the repository website field (the GitHub "homepage"), not the description.
A foreign existing repo, Worker or state bucket is a conflict.

## Environment configuration

Deployment secrets:

- `CLOUDFLARE_API_TOKEN`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `AGE_KEY` when the project has `.env.age`

Application values use the [environment workflow](environment.md). Declare
server names with `cf-stack add secret NAME`, fill `.env`, run
`npm run env:seal`, and commit `.env.age` with `.env.recipients`. `AGE_KEY` is
the production identity; create it with `cf-stack env ci-key --yes` after
sealing. Setup warns when `.env.age` exists without `AGE_KEY`, and `--deploy`
refuses. Do not also set `WORKER_SECRETS`.

Variables:

- `CLOUDFLARE_ACCOUNT_ID`
- `TF_STATE_BUCKET`

The state token can access only that bucket. The deployment token gets
Workers Scripts Write, Account Settings Read and selected service permissions.
These management permissions may span the account.

## Resume

Existing main branches use the [production guard](production-guard.md) to
coordinate local setup with Deploy. It rechecks the owned lease before
credential changes and releases it before an optional push. Old projects must
install the guard contract first; there is no unguarded fallback.

For first bootstrap into an empty repository, do not push until setup finishes.
Do not manually cancel/rerun an active guard or change concurrency contracts
while setup runs. Direct production writers outside these workflows are not
covered.

The ignored `.cf-stack/setup.json` stores ownership, token IDs/names and
completion metadata, never credential values. Keep it privately backed up if
you need setup recovery from another machine. Do not commit it.

Re-run the same setup targets. Pending orphan tokens are revoked/recreated;
delivered credentials are reused unless revoked, missing, or permissions change.
Already-created resources are retained. No state bucket or data resource is
automatically deleted.

If the journal is lost, setup will not blindly adopt same-named resources.
Use the recovery guide; do not guess ownership to make an error disappear.

## Next steps

- Follow [deployment with encrypted secrets](tutorial.md) for a complete production walkthrough.
- Read [production coordination](production-guard.md) before changing deployment or rotation workflows.
- Return to [projects](projects.md) for local application examples.
