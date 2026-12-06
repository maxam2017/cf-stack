# Production setup coordination

Checking that no deployment is running is not enough: a push could start one
immediately after the check. Existing main branches therefore use a shared
GitHub Actions mutex for setup and deployment.

## Protocol

Both `deploy.yml` and `setup-guard.yml` have workflow-level:

```yaml
concurrency:
  group: production
  queue: max
  cancel-in-progress: false
```

`queue: max` lets up to 100 runs wait instead of replacing the previous pending
run. It must be present in both workflows. GitHub can cancel additional runs
when that queue is full; strict ordering by dispatch time is not guaranteed.

1. Setup verifies the committed workflow contracts, guard script and project
   identity at a fixed main SHA.
2. It records a unique lease nonce, then dispatches **Setup guard**.
3. It waits for the matching run/attempt and its validated holding step—not
   merely a queued or in-progress workflow.
4. Before every credential creation, upload, revocation, R2 lock probe or
   variable update, it rechecks the active holding step and remaining safety
   budget.
5. It cancels only its own nonce-identified guard, and waits for cancellation
   to finish before an optional initial commit/push/deployment.

Deploy's production environment is resolved after its workflow acquires the
same concurrency group. Existing deployments finish before the guard enters;
new deployments wait while credentials are changed.

The guard has Contents read permission only. It does not enter the production
environment, read Cloudflare secrets or call cloud APIs.

## Cost and time bounds

The guard occupies a GitHub-hosted runner and consumes Actions minutes,
including in a private repository. No subscription is enabled or upgraded.

The holding script exits after 25 minutes; the running job has a 30-minute
timeout. The local CLI uses a shorter 15-minute window and stops initiating
credential mutations when less than three minutes remain.

**Queued runs do not have that running-job timeout yet.** A CLI that crashes
while waiting may leave a queued guard. Resume on the same machine or inspect
and cancel the owned run after confirming the original setup has stopped.
Do not assume every queued guard disappears 25 minutes after dispatch.

## Empty-repository bootstrap

A brand-new repository has no committed workflow to dispatch. Setup permits
bootstrap only when Contents access verifies there are no branches and there
are no active main runs. A missing/permission-masked main ref alone is not proof.

It rechecks the empty repository before protected writes. If main appears,
setup stops rather than continuing unguarded. Finish setup before pushing the
first commit, or use `setup --deploy`, which pushes only after setup finishes.

## Upgrade an older generated project

Missing or modified coordination contracts fail with
`PRODUCTION_GUARD_REQUIRED`; `--yes` does not bypass it.

1. Generate a local reference project using the same CLI version. No install
   or remote setup is needed:

   ```sh
   cf-stack create guard-reference --non-interactive --json
   ```

2. Review and add its `.github/workflows/setup-guard.yml` and
   `scripts/setup-guard.mjs` to the existing project.
3. Update the existing Deploy workflow's concurrency block to the block above,
   preserving your other deployment code.
4. Review and commit/push only these coordination changes to main. Wait for
   any current deployment to finish.
5. Rerun setup to change credentials. Do not auto-overwrite custom files or
   commit unrelated application changes as part of this upgrade.

The guard workflow/script are a versioned protocol and must match the template.
This includes the checkout action's immutable commit SHA. Older tag-based guards
must be upgraded through the procedure above before credential rotation; setup
does not rewrite remote workflows or accept an unpinned fallback automatically.
The CLI checks parsed YAML, so comments/formatting changes are harmless, but
extra permissions, environments, jobs, alternate checkout sources or altered
holding logic are rejected. Deploy may keep custom steps while retaining its
production environment and shared concurrency contract.

## Failures and recovery

`cf-stack status --json` includes `productionLease`: nonce, owner host/PID,
run URL, state and expiry when known. None of these are credentials.

- A queued timeout cancels only this setup's guard; it never cancels a Deploy run.
- If the guard is lost, rerun or close to expiry, setup stops credential work.
  Pending tokens and successful earlier steps remain recorded for recovery.
- A failed release is an error, not successful setup; no initial push is made.
- A confirmed dead process on the same host can have its owned guard recovered.
  A live/foreign-host owner is not taken over automatically.
- An ambiguous dispatch may require inspecting Actions by its recorded nonce.
  Do not delete the whole setup journal: it also tracks resource/token ownership.

For manual release, first stop the original local setup, verify that the run
title is `cf-stack setup <recorded nonce>` and the workflow is **Setup guard**,
then cancel that specific run. Do not cancel an active guard while its owner is
still changing credentials.

## Boundaries

All production workflows must cooperate with this mutex. Direct local
Terraform/`cf deploy`, other workflows/groups and concurrent edits to the
coordination contract are not serialized by it. Use the latest private setup
journal when moving between machines; do not run setup from divergent copies.

This is not an atomic transaction across GitHub and Cloudflare or a security
sandbox against repository administrators. Unexpected runner failures, manual
cancellation or network ambiguity can leave already-issued requests in flight.
No automatic rollback or universal fencing of Cloudflare APIs is claimed.
Inspect retained progress and recover forward; never disable Terraform locks.

The live Actions ordering/secret-resolution behavior still needs the
[credentialed release tests](release.md).

[GitHub concurrency reference](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
