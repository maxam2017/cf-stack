# Deploy a commit to staging

New `worker` and `web-app` projects ship an optional **Deploy staging** GitHub
Actions workflow. It deploys one reviewed commit to a fixed environment
before merge. The production workflow still deploys `main`.

## Enable staging

After running production setup in this checkout and committing the staging
workflow to `main`, select a Cloudflare account with R2 and a
`workers.dev` subdomain already enabled:

```sh
cf-stack setup --staging --account <staging-account-id> --dry-run
cf-stack setup --staging --account <staging-account-id> --yes
```

Omit `--account` in an interactive terminal to be prompted. The CLI uses the
existing repository, creates the private state bucket and scoped credentials,
and configures and enables the `staging` GitHub environment. Set
`STAGING_APP_VALUES` separately if the project needs application values.
Setup records progress in `.cf-stack/staging-setup.json` and does not deploy.

You can explicitly select the production account. Shared-account staging uses
a separate Worker, R2 state bucket and managed KV, D1 and R2 names. It rejects
writes to custom Terraform resources. Credentials and usage quotas remain
account-scoped. Use separate accounts if you need credential and quota isolation.

To update credentials on a CLI-managed staging environment, first set
`CF_STACK_STAGING_ENABLED`, `CF_STACK_PR_PREVIEW_ENABLED` and
`CF_STACK_PR_PREVIEW_CLEANUP` to `false` if enabled, and let active staging and
Preview runs finish. Run setup again. It re-enables staging; re-enable Preview
publishing and cleanup separately. Setup does not adopt existing credentials.

## Manual setup

1. Use an account with a `workers.dev` subdomain and R2
   enabled. Create a private R2 bucket dedicated to this project's staging state
   and issue R2 object read/write credentials scoped to that bucket. Staging
   uses `staging.tfstate` and its own lock. `cf-stack setup` configures production.
2. Create an API token scoped to the staging account. Grant account settings
   read, Workers Scripts edit, and edit access to services used by the project
   (KV, D1 and/or application R2). Review custom Terraform and external
   endpoints for staging isolation. Populate staging with test data.
3. In GitHub, create the `staging` environment. Limit deployment branches to
   `main` and enable required reviewers if your plan supports them. Set the
   environment variables and secrets below, then set the **repository**
   variable `CF_STACK_STAGING_ENABLED` to `true`.

| Scope                | Name                               | Value                                                                                                                      |
| -------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Environment variable | `STAGING_CLOUDFLARE_ACCOUNT_ID`    | Staging account ID                                                                                                         |
| Environment variable | `CLOUDFLARE_PRODUCTION_ACCOUNT_ID` | Actual production account ID                                                                                               |
| Environment variable | `STAGING_TF_STATE_BUCKET`          | Dedicated staging state bucket name                                                                                        |
| Environment variable | `CF_STACK_STAGING_WORKER`          | `<project>-staging-<first-8-project-id>`; required for PR Preview                                                          |
| Environment variable | `CF_STACK_STAGING_SHARED_ACCOUNT`  | `true` when using the production account, with the generated `<project>-staging-tfstate-<first-8-project-id>` state bucket |
| Environment secret   | `STAGING_CLOUDFLARE_API_TOKEN`     | Staging-only API token                                                                                                     |
| Environment secret   | `STAGING_R2_ACCESS_KEY_ID`         | Staging state bucket access key ID                                                                                         |
| Environment secret   | `STAGING_R2_SECRET_ACCESS_KEY`     | Staging state bucket secret access key                                                                                     |
| Environment secret   | `STAGING_APP_VALUES`               | JSON object of string values; required if the manifest declares server secrets                                             |

`STAGING_APP_VALUES` supplies the server names declared in `resources.json` and
can include public `VITE_*` build values. Staging does not decrypt the production
`.env.age`. Use separate values and credentials.

## Verify a change before merging

1. Push a reviewed application commit to a branch in the same repository. The
   commit must include the staging-capable template scripts. Use trusted code:
   the selected commit controls build, Terraform, migrations and deployment.
2. In **Actions → Deploy staging → Run workflow**, select **main** for the
   workflow and enter the candidate's full lowercase commit SHA. You can also
   run `gh workflow run staging.yml --ref main -f revision=<full-commit-sha>`.
3. Open the run's summary and follow the verified `workers.dev` link. The Worker
   is named `<project>-staging-<first-8-project-id>`. For a D1 change, exercise
   an endpoint that reads or writes the new schema; `/health` verifies the
   revision but doesn't exercise application queries.
4. Merge after verification. Production uses its own Worker, resources,
   credentials and state.

Staging deployments are serialized separately from production. On failure, the
summary lists the failing phase and which writes completed or may have partially
applied. Terraform deletion/replacement is blocked. Redeploying older Worker
code does not undo D1 migrations. Use compatible schemas and inspect existing
data and state before retrying. See [troubleshooting](troubleshooting.md).

The next successful deployment updates the same staging Worker. After the
first deployment, you can opt in to [PR Preview](preview.md).
Updating the CLI does not change existing projects.
