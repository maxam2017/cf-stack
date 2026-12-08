# Terraform state

Production uses one **private Standard R2 bucket**, bootstrapped before
`terraform init`, with the `production.tfstate` key. Application buckets are
separate. Optional [staging](staging.md) uses its own bucket and credentials
with the `staging.tfstate` key, even in a shared Cloudflare account.

The application state does not own its own backend bucket. Consequently,
`terraform destroy` does not remove the bucket holding the state needed to
perform that operation.

## Credentials

The S3 access key is the R2 account token's ID. Its secret access key is the
SHA-256 hash of the returned token value, as documented by Cloudflare.
The token is bucket-scoped Object Read & Write.

Only the corresponding deployment environment gets its credentials. Backend/provider
credentials come from process environment, never Terraform variables/HCL.
State and binary plans are sensitive; never commit them, expose them publicly,
or upload them as ordinary CI artifacts.

## Locking

Terraform uses `use_lockfile = true`; GitHub Actions uses a non-cancelling
production concurrency group.

Setup tests a unique disposable probe object: write with `If-None-Match: *`,
read it, require a second conditional create to fail with HTTP 412, then delete
only that probe key. It never modifies the real state or its lock.

**This probe is necessary, not a substitute for a real two-client Terraform
lock test.** Complete the credentialed release checklist.

Never use `-lock=false`. If a lock is stuck, first ensure no pipeline or local
Terraform process is active. Confirm the lock owner and follow Terraform's
documented `force-unlock` procedure only after explicit review.

## Recovery and backups

- Keep private state backups outside the application bucket's lifecycle.
- Do not assume R2 supports S3 versioning as a recovery strategy.
- Do not add expiry rules, public access or domains to the state bucket.
- If an initialized bucket disappears, setup refuses to recreate it as though
  the service were new. Recover the bucket/state first.
- Before state moves, imports or destruction, capture a private backup and
  verify the backend/account/repository identity.

## Retiring a project

There is no automatic `remove`/`destroy` CLI in V1. Disable deployment, review
and back up state/application data, deliberately destroy service resources,
and revoke the project's tokens. Delete the state bucket only when retained
state/backups are no longer needed. Deleting a GitHub repo does not retire
Cloudflare resources or revoke their credentials.
