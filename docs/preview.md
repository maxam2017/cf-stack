# Preview a pull request

New projects include an optional **PR Preview** workflow. It creates a
Cloudflare Worker Preview named `pr-<number>` under the staging Worker.
It leaves the fixed staging deployment in place. Preview works whether
staging has its own Cloudflare account or shares the production account.
In a shared account, Workers quotas apply across all deployments.

## Enable PR Preview

1. [Set up and deploy staging](staging.md) at least once. Commit
   `.github/workflows/preview-build.yml` and `.github/workflows/preview.yml` to `main`.
2. Set the GitHub **repository** variable `CF_STACK_PR_PREVIEW_ENABLED` to
   `true` to opt in to publishing. Set `CF_STACK_PR_PREVIEW_CLEANUP` to `true`
   to authorize cleanup of reserved `pr-<number>` Previews. Create the
   GitHub label `preview`.
3. Apply the `preview` label to a trusted same-repository PR targeting `main`.
   The workflow verifies the candidate SHA via `/health` and posts or updates
   its URL on the PR. Pushes to that PR update the same URL.

## Cleanup and limits

Removing the label stops subsequent deployments. Closing, merging, or
retargeting a PR away from `main` removes its Preview. Cleanup stays enabled
when publishing is paused, and an hourly or manually dispatched **PR Preview**
run checks for missed events. Before removing or publishing a Preview the
trusted workflow checks the current PR state on GitHub.

The `pull_request` workflow builds without deployment credentials. The
`workflow_run` workflow uses trusted code from `main` to validate and publish
only the matching build output.

The first version supports the standard Worker and SSR builds with no managed
bindings, Cron, or application secrets. It does not create or bind PR KV or D1
resources; use staging for those changes. Forks only use ordinary PR CI.
`workers.dev` Preview URLs are public unless protected through Cloudflare Access.
