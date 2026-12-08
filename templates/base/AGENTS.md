# Agent operating instructions

This project runs independently of the cf-stack generator.
Template: `__TEMPLATE_ID__` (**TEMPLATE_STACK**). Read `TEMPLATE.md` for its layout.
For `web-app`, keep `/health` and `/api/*` as JSON resource routes that never
fall through to HTML. `ASSETS` is reserved; keep bindings/secrets out of route
modules that are bundled for the browser, and treat `VITE_*` values as public.
Do not change project.template to convert source.

## Source of truth

- `resources.json`: managed KV, D1, R2 and Durable Object bindings, plus Cron expressions.
- Terraform provisions KV, D1 and R2 resources. Durable Object namespaces and SQLite
  class exports follow Worker deployment lifecycle through `cf` configuration.
  Never run `cf d1 create`, `cf kv namespaces create`,
  `cf r2 buckets create`, or auto-provision deployment bindings.
- `cloudflare.config.ts` binds Terraform outputs. Production must use `--no-provision`.
- Custom `.tf` files are allowed; `cf-stack add` never rewrites them.
- `cf-stack add do --binding COUNTERS --class-name Counter` records a binding and
  exported class contract. Export the class from the Worker entrypoint; `add`
  does not edit application source.

## Working safely

1. Read `resources.json` and inspect git status before editing.
2. Use `cf-stack add d1 --binding DB --non-interactive --json --dry-run` to preview.
3. Apply the approved local change without `--dry-run`; review the diff.
4. Run `npm run check`, Terraform fmt/validate, and commit only approved files.
5. Push/merge main only within the user's deployment authorization.
6. Monitor the Deploy workflow. A queued workflow is not a successful deployment.

Use [Deploy staging](__CF_STACK_DOCS__/staging.html) only with approval for the
staging target and a reviewed full commit SHA from this repository. Staging has
its own Worker, state and secrets. Verify the candidate revision
and the changed application behavior before reporting success.

PR Preview requires separate opt-in for deployment and Preview-only cleanup.
See [PR Preview](__CF_STACK_DOCS__/preview.html). Keep candidate build code in
the credential-free job and keep the publish and cleanup code on `main`.

`cf-stack setup --dry-run --non-interactive --json --account <id> --repo <owner/name>`
previews remote setup. Actual remote setup requires `--yes` after scope approval.
Initial commit/push additionally requires `--deploy`.
Existing main branches use a shared production guard. Let `cf-stack setup`
acquire and release its lease; do not cancel/rerun an active guard, change the
concurrency contract, or write to production directly while it runs. Initial
empty-repository setup must finish before the first commit is pushed.

## D1

Add SQL under `migrations/<BINDING>/`. CI applies it before publishing the Worker.
Use expand/contract migrations compatible with the running Worker. Never edit
an applied migration. Terraform's destructive-change guard does not inspect SQL.
Use `npm run migrate:local` to apply migrations to local databases.

## Credentials and recovery

Never print credentials, read secret values for diagnostics, commit `.cf-stack`,
upload Terraform state/plan artifacts, disable state locking, or silently switch
from environment secrets to repository secrets.

Setup reads `CF_STACK_BOOTSTRAP_TOKEN` (Account API Tokens: Edit) from the local
environment only. Never add it to the repo, workflow, arguments or JSON output;
revoke it when credential rotation no longer needs it.

Application values use the committed environment workflow. Declare a server
name with `cf-stack add secret NAME`, set it with `cf-stack env set NAME`
(hidden prompt or `--stdin`), then run `npm run env:seal` and commit `.env.age`
with `.env.recipients`. Never commit `.env` or pass values as flags.
`npm run env:unseal` restores local values; `npm run env:check` reports drift
and build leaks by name. `VITE_*` values are public browser code.

CI decrypts `.env.age` with the production `AGE_KEY` secret. Create it with
`cf-stack env ci-key --yes`, then reseal and commit. `.env.age` and
`WORKER_SECRETS` must not both be configured. Typed access comes from
`resources.json`; do not hand-edit generated types.

On failure, report the error code, completed steps and documentation URL.
Resume setup rather than deleting/recreating data. Terraform delete/replace is
blocked unless explicitly authorized using the documented manual workflow.

Documentation: **CF_STACK_DOCS**/agents.html
