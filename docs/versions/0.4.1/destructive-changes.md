# Deployment stopped: destructive change

`DESTRUCTIVE_CHANGE` means the Terraform plan contains a delete, including either
replacement order (`delete → create` or `create → delete`).

The saved plan was **not applied** and the Worker was **not published by this
attempt**. Backend initialization/locking and earlier deployments may already
exist. This is not a transactional rollback.

## If destruction was accidental

1. Read the resource address/actions in the workflow log.
2. Compare the exact commit's resource keys/names with the last good version.
3. Restore an accidental edit, or use an intentional Terraform state move when
   only the logical address changed.
4. Push the correction and review the new plan.

Do not authorize a replacement merely to make CI green.

## If destruction is intended

1. Confirm account, repo, project and exact commit SHA.
2. Back up application data and private Terraform state; test recovery.
3. Read the plan and accept data-loss/downtime consequences.
4. Run the **Deploy** workflow manually on main.
5. Set `allow_destructive` to true and enter the exact project name in
   `confirm_project`.
6. Verify the workflow uses the intended commit, then inspect the resulting
   resource IDs, migrations and health check.

The manual workflow builds a fresh plan at its fixed checkout SHA. Any new
change requires another review; do not treat project confirmation as permanent
authorization for all future deletes.

## Important limits

This is an accidental-deletion guard, not a defense against a malicious writer
who can change workflows/scripts. Terraform tokens may manage the whole account.
SQL migrations and Worker code can also delete data; this guard cannot prove
those safe.

If Terraform succeeds but migrations/build/publish fail, resources may already
be changed. Fix forward using the retained state; do not recreate databases
as an automatic recovery action.
