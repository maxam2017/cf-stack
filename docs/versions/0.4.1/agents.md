# Agent operating contract

An agent may execute the complete approved workflow. It does not need a human
confirmation between every safe step, but must stay within the approved
account, repo, resource and deployment scope.

## Discover → preview → approve → execute → verify

```sh
cf-stack --help --json
cf-stack create demo-service --resource d1:DB --non-interactive --json --dry-run
cf-stack create demo-service --resource d1:DB --non-interactive --json
cf-stack setup --directory demo-service --account <id> --repo <owner/name> \
  --non-interactive --json --dry-run
```

After authorization, rerun setup with `--yes`, plus `--deploy` only when
initial commit/push and first deployment are authorized.
Existing main branches use the shared [production guard](production-guard.md).
Let the CLI acquire/release its lease; do not cancel or rerun an active guard,
change its protocol, or bypass it with direct production writes.
Initial empty-repository setup must finish before the first push.

Authentication uses browser/device approval via `gh auth login` and either an
explicit `CF_STACK_BOOTSTRAP_TOKEN` or `cf auth login`. An agent must not bypass
this by scraping a credential file, and must never print or persist the token.

## JSON contract

Success:

```json
{
  "schemaVersion": 1,
  "ok": true,
  "command": "add",
  "data": { "type": "d1", "binding": "DB", "remoteChanges": false },
  "nextActions": ["Review git diff", "npm run check"]
}
```

Failure:

```json
{
  "schemaVersion": 1,
  "ok": false,
  "error": {
    "code": "CONFIRMATION_REQUIRED",
    "message": "Review the remote operation scope first.",
    "retryable": false,
    "documentation": "https://maxam2017.github.io/cf-stack/agents.html"
  }
}
```

Fields inside `data` depend on the command. Error details can contain completed
steps, workflow URL and a suggested preview command. Never parse progress stderr
as a protocol. No secrets are returned in success/error payloads.

`BINDING_CONFLICT` (exit 3) includes `binding`, `existingType`, `requestedType`,
and `suggestedBinding` in error details. Bindings are code identifiers, not
Cloudflare resource names. Choose an unused binding for the **new** resource;
never rename/remove an existing binding automatically to resolve a conflict.
Generated physical names are saved in resources.json and must remain stable.

## Retry rules

1. Read the error code and linked guide; inspect `status`.
2. Fix missing inputs/access or an expected service failure.
3. Re-run the same approved operation. Setup retains completed resources and
   replaces orphan credentials; add is idempotent for an identical binding.
4. Stop if the account, repo, resource identity, spending authorization or
   destructive scope would change.

Do not retry endlessly. `retryable` means recovery may be possible, not that
immediate repetition will solve the problem.

## Repository work

Select `--template worker|web-app` during create. It defaults to worker and is
recorded in `project.template`; older manifests may omit it. `web-app` reserves
`ASSETS`, renders with React Router SSR and keeps `/health` and `/api/*` as JSON
resource routes. Keep server bindings/secrets out of modules bundled for the
browser and treat `VITE_*` values as public. `add` never converts templates or
overwrites application source.

Read the generated `AGENTS.md`. `resources.json` is the standard resource source.
Use direct argv invocation rather than interpolating user values into a shell.
Application values use `cf-stack add secret NAME`, `cf-stack env set NAME
--stdin` (or a hidden prompt), `npm run env:seal` and a committed `.env.age`.
Never pass a value as an argument, print a value, or bypass the public-repository
guard. The CI identity is the production `AGE_KEY` secret; create it only with
explicit approval via `cf-stack env ci-key --yes`.
Review diffs before committing. On existing repos, setup never auto-commits
unrelated changes. A workflow trigger is not success: check its conclusion and
the expected revision's `/health`. After the first verified deploy, setup sets
the repository website (homepage) to the workers.dev URL and keeps the
`cf-stack-<project UUID>` description as the ownership marker; rerun setup to
retry that update.

Do not weaken guards, replace environment secrets with repo secrets, disable
Terraform locks, inspect secret values for diagnostics, or upload state/plan
artifacts. SQL migrations require review independently of Terraform.
