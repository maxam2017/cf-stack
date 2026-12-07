# Environment and secrets

Generated projects keep local values and committed ciphertext in one place.
Values are never accepted as CLI flags. For a step-by-step project, see the
[end-to-end tutorial](tutorial.md).

## Two kinds of values

| Kind        | Names                            | Reaches                      | Storage                 |
| ----------- | -------------------------------- | ---------------------------- | ----------------------- |
| Public      | `VITE_*`                         | Browser bundle at build time | Encrypted in `.env.age` |
| Server-only | `API_KEY`, other uppercase names | Worker as `env.API_KEY`      | Encrypted in `.env.age` |

Only `VITE_*` reaches the browser. Never put a server value in a `VITE_*` name.
Hono uses `c.env.API_KEY`; React Router loaders read
`context.get(cloudflareContext).env.API_KEY`.
`VITE_*` values are still encrypted at rest in the repository because the
plaintext `.env` is local-only.

## Files

| File                         | Purpose                              | Git          |
| ---------------------------- | ------------------------------------ | ------------ |
| `.env`                       | Working values                       | Ignored      |
| `.env.example`               | Names and comments                   | Committed    |
| `.env.recipients`            | age public keys (not secret)         | Committed    |
| `.env.age`                   | Encrypted values, ASCII armor        | Committed    |
| `.env.age.meta.json`         | Key names, recipient hash, seal time | Committed    |
| `~/.config/cf-stack/age.key` | Your private identity                | Never commit |
| `resources.json`             | `secrets` lists server names         | Committed    |

Key names in `.env` are not secret. The committed metadata never contains
values. Set `CF_STACK_AGE_KEY_FILE` to use a different identity path.

## First setup

```sh
npm install
cf-stack env init
cf-stack add secret API_KEY
cf-stack env set API_KEY
cf-stack env set VITE_APP_TITLE
npm run env:seal
```

`env init` writes the env files and npm scripts, creates a private age identity
if none exists, and records its public recipient. An existing identity is
reused, never replaced. Back it up in your password manager.

`env set` prompts with hidden input. For scripts and CI, pipe the value instead
so it never appears in shell history or a process list:

```sh
printf '%s\n' "$API_KEY_VALUE" | cf-stack env set API_KEY --stdin
```

Declare server names first with `cf-stack add secret NAME`. The declaration
updates `resources.json`, `src/env.d.ts` and local bindings.

Commit these files together:

```sh
git add .env.age .env.age.meta.json .env.recipients .env.example resources.json
```

Never commit `.env`. Sealing refuses a `.env` that git already tracks.

## Daily development

```sh
npm run env:unseal   # rebuild .env from .env.age
npm run dev
```

`npm run env:check` reports missing or undeclared keys, drift between `.env`
and `.env.age`, changed recipients and server values found in build output. It
prints names only. `npm run env:show` lists names, scope and presence.

## Add a teammate or machine

1. They run `cf-stack env init` and send the printed `age1...` public key.
2. You add it with `cf-stack env init --recipient age1...`.
3. Run `npm run env:seal` and commit `.env.age` with `.env.recipients`.
4. They run `npm run env:unseal`.

A machine without a recipient's private key cannot decrypt `.env.age`.

## CI deployments

CI has no `.env`. Store a project-specific identity as the production secret
`AGE_KEY`:

```sh
cf-stack env ci-key --yes
npm run env:seal
git add .env.age .env.recipients
```

`env ci-key` creates an identity, adds its recipient and writes the private key
to GitHub through `gh` stdin. The key is not kept locally. It requires a sealed
environment, an existing setup-created production environment, repository access
and explicit `--yes`, and never falls back to repository secrets.

During deployment the runner decrypts `.env.age`, passes server values to
`cf deploy` through a mode-0600 JSON file, exposes `VITE_*` only to the build,
scans build output for leaked server values, and deletes temporary files in a
`finally` block.

If `.env.age` exists without `AGE_KEY`, `setup` warns and `setup --deploy`
refuses. Deployment fails before Terraform. Do not also set `WORKER_SECRETS`;
mixing both sources is a hard error. Without `.env.age`, the legacy
`WORKER_SECRETS` JSON path still works.

## Rotate and remove

```sh
cf-stack env set API_KEY
npm run env:seal
git add .env.age .env.age.meta.json
```

`cf-stack env unset API_KEY` removes the value and its `resources.json`
declaration; remove code that reads it before deploying. Re-sealing does not
rotate values by itself, so rotate the provider credential when needed.
Removing a local name does not delete an already deployed Worker secret; delete
it in the Cloudflare dashboard if the value must no longer exist.

To remove a recipient, delete their `age1...` line from `.env.recipients`, run
`npm run env:seal`, and commit. They keep any old ciphertext and copies of
values they already had; rotate exposed secrets separately.

## Lost key or public repository

There is no recovery without a private key. Create a new `.env`, add the
remaining recipients, seal it, commit, and rotate every value that was in the
old file.

`env init`, `env seal` and `env ci-key` refuse public repositories unless
`--allow-public` is passed. Ciphertext is encrypted, but anyone can read
recipients, key names, metadata and old committed versions forever. After
review, pass the flag to each command that needs it.

## Upgrading older projects

This workflow requires the generated scripts shipped with 0.3.0. Projects
created by an earlier version must update `scripts/manifest.mjs`,
`scripts/types.mjs`, `scripts/deploy.mjs`, `cloudflare.config.ts` and the deploy
workflow from the current template before declaring server secrets. The CLI
refuses `add secret` and `env ci-key` rather than writing files that an older
project cannot read. `VITE_*` values alone still work after `env init`.

## Safety rules

- Values are accepted only through a hidden prompt or `--stdin`.
- JSON output, errors and reports contain names and file paths, not values.
- `.env` is mode 0600 and must stay ignored.
- Managed env files, examples, recipient files and age identities must be regular,
  single-link files. Symlinks/hardlinks/non-regular targets fail with `UNSAFE_PATH`;
  `--force` permits replacing a regular file, not bypassing path safety.
- Writes atomically replace directory entries using private temporary files.
  Keep project/identity directories trusted and free from concurrent untrusted
  writers; path APIs are not a same-user filesystem sandbox.
- Deployment rejects missing or undeclared server keys.
- The build leak guard fails deployment when a server value appears in output.
- Commit `.env.age` and `.env.recipients` together so recipients stay in sync.

For projects generated before this hardening, create a fresh local reference
project with the current CLI and review/copy `scripts/env.mjs` and
`scripts/deploy.mjs` together. The deploy script uses the environment module's
credential-filtering helper. Do not regenerate application source, replace
custom Terraform, or overwrite `.env`, `.env.age`, recipients or identities.
Workflow pin changes require a separate reviewed guard upgrade as documented in
[production coordination](production-guard.md#upgrade-an-older-generated-project).

Related: [Security and costs](security.md), [Cloud setup](setup.md),
[CLI reference](cli.md), [Deploy with encrypted secrets](tutorial.md),
[Choose a project](projects.md).
