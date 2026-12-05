# Cloud setup

## What setup does

1. Checks pinned cf, Terraform, personal GitHub account/plan and permissions.
2. Creates an owned repository with a `cf-stack:<project UUID>` description.
   Existing main branches then acquire a production coordination guard.
3. Configures production to allow only main, preserving existing protection rules.
4. Creates a private Standard state bucket with a stable project-unique name.
5. Creates per-project state/deployment tokens using the cf OAuth session.
6. Verifies R2 read/write and conditional-create behavior.
7. Writes environment secrets through gh stdin and nonsecret environment variables.
8. Only with `--deploy`: initializes an initial commit if needed, pushes main,
   watches the workflow and verifies project identity/revision at `/health`.

State bucket, Workers subdomain and API token provisioning are bootstrap
concerns, outside the application's self-referential Terraform state.

## Authorization

`cf auth login --use-keyring` performs browser/device approval and lets cf
refresh its own OAuth session. We never read or upload its refresh token.
Use a Super Administrator or API Token Provisioning role.

Token creation requires `account_api_tokens:create` plus OAuth scopes capable
of granting the permissions requested by the child tokens. Resolve permission
IDs from the API; never guess IDs from display names.

Setup refuses an ambient `CLOUDFLARE_API_TOKEN` / Global API key, which could
silently override the intended OAuth login. Unset those variables for bootstrap.

## GitHub

Use `gh auth login --scopes workflow`. The identity must own the target personal repository.
Its authentication needs repository creation/settings, Actions secrets, and
workflow push access. With HTTPS pushes, configure `gh auth setup-git` yourself
if your normal Git credential helper is not already configured.

Private projects require Pro. If GitHub does not report a supported plan, setup
fails before provisioning Cloudflare resources; it never makes a repo public
or silently uses less-protected repository secrets.

The ownership marker is intentional: do not change it while setup may need
to resume. A foreign existing repo, Worker or state bucket is a conflict.

## Environment configuration

Secrets:

- `CLOUDFLARE_API_TOKEN`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- Optional `WORKER_SECRETS`: JSON object of application secrets.

For typed access to an application secret, add a user-owned `src/secrets.d.ts`:

```ts
interface Env {
  API_KEY: string;
}
```

This merges with generated Env fields without editing the generated file.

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
