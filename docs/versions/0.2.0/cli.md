# CLI reference

## Common flags

| Flag                | Meaning                                                     |
| ------------------- | ----------------------------------------------------------- |
| `--directory`, `-d` | Target project directory; for create, exact new target path |
| `--non-interactive` | Never prompt; fail on missing required inputs               |
| `--json`            | One JSON result on stdout; also disables prompts            |
| `--dry-run`         | Offline preview; no files or remote resources are changed   |
| `--yes`, `-y`       | Approve documented remote setup, not arbitrary deletion     |
| `--help`, `-h`      | Help; combine with `--json` for machine-readable options    |

Without a TTY, the CLI never starts a wizard. Progress is written to stderr.
Dry-run describes intended operations; it does not certify cloud access.

## create

Use `--template worker|backend|frontend|fullstack` to choose a
[project template](templates.md). The default is `worker`; interactive mode
asks for the template. Template selection is only available during creation.
JSON results and previews include `data.template`.

```sh
cf-stack create my-service --visibility private \
  --resource kv:CACHE --resource d1:DB --resource r2:FILES \
  --schedule "*/5 * * * *"
```

Name: lowercase slug, 3–32 characters. Visibility defaults to private.
Use repeated `--resource type:BINDING` and repeated `--schedule`.
Bindings are uppercase identifiers; `CF_STACK_*` is reserved.
`ASSETS` is also reserved in frontend and fullstack projects.
They are code identifiers (`env.DB`), shared across all resource types.
The wizard validates duplicates immediately and stays on the same question.
Non-interactive duplicate declarations return `BINDING_CONFLICT` with the
existing/requested resource types and an unused suggested binding.

Physical resource names are generated separately as
`{project-name}-{kv|d1|r2}-{6-hex-suffix}` and stored, not regenerated on retries.
The short suffix is derived from the project's random UUID and binding so add
previews match execution. Existing resources and state bucket names are unchanged.

`--install` installs project dependencies. Non-interactive creation does not
install packages unless requested. Interactive mode offers installation and
remote setup after creating local files.

Explicit remote continuation:

```sh
cf-stack create my-service --install --setup --deploy \
  --account <id> --repo <owner/name> --yes --non-interactive --json
```

Existing target paths are never overwritten.

## setup

```sh
cf-stack setup --account <id> --repo <owner/name> --dry-run --json
cf-stack setup --account <id> --repo <owner/name> --yes
cf-stack setup --yes --deploy
```

After initial setup, immutable targets are read from the local journal.
Changing account/repository/identity/visibility is refused.

Without `--deploy`, setup does not commit or push. It may rotate credentials
when selected service permissions change.

Set `CF_STACK_BOOTSTRAP_TOKEN` to an Account API token with Account API Tokens:
Edit plus the permissions being provisioned. It is used only for local cf
subprocesses. `CLOUDFLARE_API_TOKEN` is a fallback. `cf auth login` works only
when its OAuth grant includes `account_api_tokens:create`; verify with
`cf auth whoami --json`. Global API keys are refused.

## add

```sh
cf-stack add d1 --binding DB
cf-stack add kv --binding CACHE --name my-explicit-cache-name
cf-stack add r2 --binding FILES
cf-stack add cron --schedule "0 * * * *"
```

Local changes only. The same binding/type/name is an idempotent no-op.
Conflicting bindings fail. D1 gets an empty migrations directory, not an
invented schema. Generated types are reconciled; custom `.tf` files are untouched.

## status / doctor

`status` reads local completion/target/workflow metadata.
`doctor` checks local tool availability without reading credentials or accessing
cloud accounts. Neither command guarantees cloud authentication.

## Exit codes

| Code | Meaning                                                             |
| ---- | ------------------------------------------------------------------- |
| 0    | Success                                                             |
| 1    | Unexpected internal failure                                         |
| 2    | Invalid arguments/input or cancellation                             |
| 3    | Binding, ownership, target, path or working-tree conflict           |
| 4    | Missing prerequisite, authentication, permission or plan support    |
| 5    | External command, response or deployment failure                    |
| 6    | Explicit approval or safety requirement not satisfied               |
| 7    | Local operation lock or shared production guard coordination failed |

Parse `error.code` for specific recovery; do not rely on human message wording.
