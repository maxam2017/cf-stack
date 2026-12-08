# Troubleshooting

Start with `cf-stack status --json` and `cf-stack doctor --json`.
Do not copy credentials, Terraform state, binary plans or raw token responses
into issue reports.

| Error                                                    | Next action                                                                                                                                                                                                          |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INVALID_INPUT` / `INVALID_MANIFEST`                     | Read CLI help/schema, correct inputs; don't retry unchanged                                                                                                                                                          |
| `BINDING_CONFLICT`                                       | Give the new resource an unused code binding, e.g. KV `CACHE`, D1 `DB`, R2 `FILES`; don't rename an existing resource to bypass this                                                                                 |
| `CONFIRMATION_REQUIRED`                                  | Review dry-run; authorize setup with `--yes` if in scope                                                                                                                                                             |
| `DEPENDENCIES_MISSING` / `LOCKFILE_MISSING`              | Run npm install in the generated project                                                                                                                                                                             |
| `UNSUPPORTED_CF_VERSION`                                 | Restore the pinned cf version/lockfile                                                                                                                                                                               |
| `AUTH_ENV_CONFLICT`                                      | Unset the Global API key; use `CF_STACK_BOOTSTRAP_TOKEN` or cf OAuth                                                                                                                                                 |
| `TOKEN_PROVISIONING_REQUIRED`                            | Cloudflare denied account-token provisioning. Check `account_api_tokens:create` with `cf auth whoami --json`, or create an Account API token with Account API Tokens: Edit and set `CF_STACK_BOOTSTRAP_TOKEN`        |
| `BOOTSTRAP_TOKEN_INSUFFICIENT`                           | Grant the bootstrap token Account API Tokens: Edit and every permission being provisioned                                                                                                                            |
| `MISSING_PERMISSION`                                     | The permission group is not exposed to this credential; verify the account role/scopes or bootstrap token. Non-selectable baseline groups such as Account Settings Read are accepted when token creation allows them |
| `ENVIRONMENT_UNAVAILABLE`                                | GitHub rejected the production environment or its secrets. Check repository visibility/plan support and gh admin access; setup never falls back to repository secrets                                                |
| `GITHUB_SECRET_UPLOAD_FAILED`                            | GitHub could not store a production environment secret; check gh authentication and retry                                                                                                                            |
| `RESOURCE_EXISTS`                                        | Inspect ownership; choose another project name, do not force adoption                                                                                                                                                |
| `SETUP_TARGET_CHANGED`                                   | Restore the original identity/targets or create a separate project                                                                                                                                                   |
| `SECRET_CONFLICT`                                        | Review manually provisioned credentials; no silent overwrite                                                                                                                                                         |
| `R2_UNAVAILABLE`                                         | Enable R2 manually, verify bootstrap token R2 permissions, then resume setup                                                                                                                                         |
| `WORKERS_SUBDOMAIN_REQUIRED`                             | Initialize workers.dev in Dashboard; retry                                                                                                                                                                           |
| `R2_LOCK_PROBE_FAILED`                                   | Check scope/propagation/conditional writes; never disable locks                                                                                                                                                      |
| `STATE_BUCKET_MISSING`                                   | Recover state instead of creating an empty replacement                                                                                                                                                               |
| `DIRTY_WORKTREE`                                         | Review and commit locally; setup won't commit unrelated work                                                                                                                                                         |
| `GIT_REMOTE_CONFLICT` / `GIT_ROOT_CONFLICT`              | Correct repository boundaries without discarding work                                                                                                                                                                |
| `OPERATION_LOCKED`                                       | Inspect lock host/PID; don't remove an active lock                                                                                                                                                                   |
| `PRODUCTION_GUARD_REQUIRED`                              | Install the committed guard workflow/script and update Deploy concurrency; `--yes` cannot bypass this                                                                                                                |
| `PRODUCTION_GUARD_ACTIVE` / `_TIMEOUT`                   | Let the recorded guard/deployment finish; never cancel an active unrelated run                                                                                                                                       |
| `PRODUCTION_GUARD_LOST` / `_EXPIRING`                    | Stop credential work, inspect `productionLease`, and rerun with a fresh lease                                                                                                                                        |
| `PRODUCTION_GUARD_RELEASE_FAILED` / `_RECOVERY_REQUIRED` | Do not push; verify the recorded run belongs to this setup before manual cancellation                                                                                                                                |
| `PRODUCTION_GUARD_UNAVAILABLE` / `_IDENTITY_MISMATCH`    | Fix Actions/Contents access; never bypass the mutex or cancel a mismatched run                                                                                                                                       |
| `DESTRUCTIVE_CHANGE`                                     | Read the dedicated destructive-change guide                                                                                                                                                                          |
| `DEPLOYMENT_FAILED`                                      | Open `workflowUrl` and fix the failed step (code, migration or account plan limit); resources are retained, then rerun setup                                                                                         |
| `HOMEPAGE_UPDATE_FAILED`                                 | Deployment succeeded but the repository website could not be updated; fix gh admin access and rerun setup                                                                                                            |
| `SMOKE_TEST_FAILED`                                      | Inspect the published revision, DNS and runtime logs; retain data                                                                                                                                                    |

## Setup stopped halfway

Read `completedSteps`, fix the cause, and rerun the same setup. An incomplete
token delivery is recoverable because pending token identity was recorded before
creation; old delivered credentials remain active until replacement delivery.

Cloud APIs cannot atomically create resources and record local ownership.
The state bucket's unique project name and persisted intent recover a lost
create response; they are not a cryptographic ownership proof.

If the local journal is lost, restore your private copy. Otherwise inspect
Dashboard/repo markers and document a manual recovery. V1 does not provide an
unsafe `--adopt` or `--force` switch to guess ownership.

## Workflow failures

Follow the reported workflow URL. First deployment may take several minutes.
Setup waits for the specific commit and verifies project UUID plus revision.
A retry can rerun a failed run, but cannot fix invalid code or a bad migration.

Use the deployment summary to decide whether to retry:

- **Before apply:** fix the configuration, state access, or plan issue first.
  Inspect unexpected changes before applying any plan.
- **Apply or D1 migration started:** the environment may be partially updated.
  Compare Terraform state and the D1 migration history with the requested
  revision before retrying. Keep existing resources and applied SQL intact.
- **Worker publish completed:** compare the revision observed on `/health` with
  the requested revision. Inspect the Worker deployment and runtime errors.
  Releasing older Worker code, when compatible, does not restore D1 data.

Subprocess diagnostics are intentionally withheld where responses may contain
credentials. Reproduce a failing **nonsecret** check directly, with log redaction;
never run raw token creation just to obtain a more verbose error report.

## Local lock files

Local operations share `.cf-stack/project.lock`. A dead PID on the same host
can be recovered automatically. A live PID, another host or unreadable lock
fails closed. Confirm there is no active operation before manually removing
that specific lock; never delete the whole `.cf-stack` directory to unlock.
