# Deploy with encrypted secrets

This walkthrough takes one project from an empty directory to a deployed Worker
with a database, a cache, one server-only secret and one public build value. It
also covers a teammate, a second machine, rotation and recovery.

It uses the web-app template. The environment steps are the same for every
template. Complete the [quick start](getting-started.md) first if you have not
run a generated project locally.

For a local-only first project, choose the [JSON API](worker-project.md) or
[SSR web app](web-app-project.md). This walkthrough is the production path.
It starts a new project rather than modifying a project from another tutorial.

## What you will build

| Piece         | Example name     | Reaches               | Stored as                    |
| ------------- | ---------------- | --------------------- | ---------------------------- |
| Server secret | `API_KEY`        | Worker: `env.API_KEY` | Encrypted in `.env.age`      |
| Public value  | `VITE_APP_TITLE` | Browser bundle        | Encrypted in `.env.age`      |
| D1 database   | binding `DB`     | Worker: `env.DB`      | `resources.json` + Terraform |
| KV namespace  | binding `CACHE`  | Worker: `env.CACHE`   | `resources.json` + Terraform |

The browser never receives `API_KEY`. The Worker never needs the plaintext
`.env` in production; CI decrypts `.env.age` with the `AGE_KEY` secret.

## Before you start

- Node.js 22.23+ and npm.
- Terraform 1.10–1.x installed locally.
- Git, `gh`, and a Cloudflare account with R2 and a workers.dev subdomain.
- Your 32-character Cloudflare account ID.
- A GitHub login that can create a repository and a production environment.

Authenticate before the cloud steps:

```sh
gh auth login --scopes workflow
npx cf auth login --use-keyring
```

See [Cloud setup](setup.md) if OAuth cannot create Account API tokens.

## Step 1 — Create the project

```sh
npx cf-stack create support-inbox \
  --template web-app \
  --visibility private \
  --resource d1:DB --resource kv:CACHE \
  --non-interactive --json
cd support-inbox
npm install
```

`DB` and `CACHE` are code bindings, not Cloudflare resource names. The physical
names are generated and saved in `resources.json`. The command only writes local
files; it does not create cloud resources.

## Step 2 — Run it locally

```sh
npm run dev
```

Open the printed URL. The page is rendered on the Worker by a React Router
loader, and `GET /health` reports the project ID and revision. The first run
uses emulated D1 and KV bindings, so no cloud account is needed yet.

Keep this terminal running while you work, or stop it and restart after adding
values. Vite and `cf dev` read `.env` from the project root.

## Step 3 — Decide names and scopes

Use two rules:

1. `VITE_*` means “safe to publish in the browser bundle”.
2. Every other uppercase name is server-only and must be declared first.

Never move a server value into a `VITE_*` name to make it “easier” to read in
the client. That publishes it to every visitor.

## Step 4 — Create the encrypted environment

```sh
npx cf-stack env init
npx cf-stack add secret API_KEY
npx cf-stack env set API_KEY
npx cf-stack env set VITE_APP_TITLE
```

`env init` is offline and opt-in. It:

- adds the env npm scripts and `scripts/env.mjs` if missing;
- creates `.env.recipients`;
- creates a private age identity if none exists;
- prints the public `age1...` recipient.

`env set` asks for the value with hidden input. For scripts, pipe it so it never
enters shell history or a process list:

```sh
printf '%s\n' "$API_KEY_VALUE" | npx cf-stack env set API_KEY --stdin
```

Back up the identity now. Its default location is:

```text
~/.config/cf-stack/age.key
```

Without that file (or a restored `CF_STACK_AGE_KEY`) `.env.age` cannot be
decrypted, by you or anyone else. Store it in a password manager, not in the
repository. `CF_STACK_AGE_KEY_FILE` can point at another path.

The relevant part of `resources.json` now declares the server name:

```json
{
  "secrets": ["API_KEY"]
}
```

## Step 5 — Seal and review

```sh
npm run env:seal
npm run env:check
npx cf-stack env show
git status --short
```

`seal` encrypts `.env` into `.env.age` and writes names-only metadata. It never
modifies `.env`. `env:check` reports missing or undeclared names, drift between
`.env` and `.env.age`, changed recipients and, with `--built`, server values
found in build output. Reports contain names, never values.

`env show` lists each name, its scope (`server` or `public`), whether it is
declared, present locally and sealed.

Before continuing, confirm:

- `.env` is ignored;
- `.env.age`, `.env.recipients` and `.env.age.meta.json` exist;
- `resources.json` contains `"secrets": ["API_KEY"]`;
- `git status` does not list `.env`.

Do not commit yet if you plan to use `setup --deploy` for the first commit. If
you do commit now, commit the resealed files again after Step 7.

Optional: check the production build for leaks.

```sh
npm run build
npm run env:check -- --built
```

## Step 6 — Preview cloud setup

```sh
npx cf-stack setup --account <account-id> \
  --repo <your-login/support-inbox> --dry-run --json
```

Read the preview: repository name, state bucket, permissions and planned
secrets. `--dry-run` does not authenticate to Cloudflare or GitHub and does not
change anything.

## Step 7 — Create cloud resources without deploying

After reviewing the target, run:

```sh
npx cf-stack setup --account <account-id> \
  --repo <your-login/support-inbox> --yes
```

This creates the owned repository, the private Terraform state bucket, the
deployment credentials and the GitHub production environment. It does not
commit or push.

Because `.env.age` exists without a CI identity yet, setup warns that `AGE_KEY`
is missing. That is expected. Do not add `AGE_KEY` by hand and do not set
`WORKER_SECRETS` as a fallback.

## Step 8 — Add the CI identity

CI has no local age key. Create a project-specific identity for it:

```sh
npx cf-stack env ci-key --repo <your-login/support-inbox> --yes
npm run env:seal
npm run env:check
```

`env ci-key`:

- checks that setup created the `production` environment;
- writes a new private identity to the production secret `AGE_KEY` through
  `gh` stdin;
- adds only its public recipient to `.env.recipients`;
- leaves no private key on disk;
- never falls back to repository secrets.

Then `env:seal` re-encrypts `.env.age` for the new recipient. If you skip the
reseal, CI cannot decrypt the committed ciphertext.

If you already created a Git commit, stage the new files now:

```sh
git add .env.age .env.age.meta.json .env.recipients
git commit -m "Add CI age recipient"
```

## Step 9 — Deploy

```sh
npx cf-stack setup --account <account-id> \
  --repo <your-login/support-inbox> --yes --deploy
```

`--deploy` authorizes the first commit or push and waits for the workflow. On a
brand-new project it creates the initial commit, pushes `main`, waits for the
Deploy run, checks `/health` for the expected project ID and revision, and then
sets the verified workers.dev URL as the repository website.

If the project already has commits, commit every local change first.
`setup --deploy` refuses a dirty worktree instead of committing unrelated work.

## Step 10 — Verify

Setup prints the verified URL. Check it yourself:

```sh
curl -sS https://support-inbox.<your-subdomain>.workers.dev/health
curl -sS https://support-inbox.<your-subdomain>.workers.dev/
```

The health response includes `ok: true`, the project ID and the deployed
revision. A workflow that turns green is not enough; the revision check is the
deployment proof.

## Step 11 — Change a value

Edit the value, reseal, and push to `main`:

```sh
npx cf-stack env set API_KEY
npm run env:seal
npm run env:check
git add .env.age .env.age.meta.json
git commit -m "Rotate API key"
git push
```

The Deploy workflow runs tests and type checks, plans and applies Terraform,
runs migrations, builds, decrypts `.env.age` with `AGE_KEY`, gives server values
to `cf deploy` through a temporary mode-0600 JSON file, injects only `VITE_*`
into the build, scans the build output for leaked server values, deploys, and
verifies `/health` against the pushed revision. Temporary files are deleted in
a `finally` block.

Changing only `VITE_*` follows the same path. The new public value appears after
the next successful deployment.

## Step 12 — Add a teammate or machine

A teammate on a fresh clone:

1. They run `npm install` and `npx cf-stack env init`.
2. `env init` prints their `age1...` public recipient. They send it to you.
3. You run:

   ```sh
   npx cf-stack env init --recipient age1...
   npm run env:seal
   git add .env.age .env.age.meta.json .env.recipients
   git commit -m "Add teammate age recipient"
   git push
   ```

4. They run `git pull` and `npm run env:unseal`.

They can now decrypt `.env.age`. They still cannot decrypt old commits made
before their recipient was added.

A second machine of your own does not need a new recipient. Restore the same
identity file from your password manager to `~/.config/cf-stack/age.key` (mode
0600), clone the repository, and run `npm run env:unseal`.

`env unseal` refuses to overwrite an existing `.env`. Move it aside, or pass
`--force` deliberately.

## Step 13 — Rotate and remove

Rotate a provider credential:

```sh
npx cf-stack env set API_KEY
npm run env:seal
git add .env.age .env.age.meta.json
git commit -m "Rotate API key"
git push
```

Remove a name:

```sh
npx cf-stack env unset API_KEY
npm run env:seal
npm run env:check
```

Then delete code that reads it, commit, and push. Removing a name does not
delete an already deployed Worker secret; delete it in the Cloudflare dashboard
if it must no longer exist.

Remove a teammate by deleting their `age1...` line from `.env.recipients`,
running `npm run env:seal`, and committing both files. They keep old ciphertext
and any values they already saw, so rotate exposed values separately.

There is no recovery without a private key. If every key is lost, create a new
`.env` with the remaining recipients, seal it, commit it, and rotate every value
that was in the old file.

## Troubleshooting

| Symptom                    | Meaning                               | Fix                                                                    |
| -------------------------- | ------------------------------------- | ---------------------------------------------------------------------- |
| `NO_IDENTITY`              | No local private key                  | Restore `age.key`, or set `CF_STACK_AGE_KEY` / `CF_STACK_AGE_KEY_FILE` |
| `DECRYPT_FAILED`           | Your key is not a recipient           | Ask for a reseal with your recipient                                   |
| `ENV_EXISTS`               | `.env` already exists                 | Move it aside, or use `--force` deliberately                           |
| `ENV_TRACKED`              | `.env` is in git                      | `git rm --cached .env`, then seal                                      |
| `NO_RECIPIENTS`            | `.env.recipients` is empty            | Run `npx cf-stack env init`                                            |
| `SECRET_NOT_DECLARED`      | Name is missing from `resources.json` | Run `npx cf-stack add secret NAME`                                     |
| `PUBLIC_REPOSITORY`        | Public repo guard                     | Review the exposure; then pass `--allow-public`                        |
| `NO_SEALED_ENV`            | `ci-key` before sealing               | Run `npm run env:seal` first                                           |
| `ENVIRONMENT_MISSING`      | No GitHub production environment      | Run `cf-stack setup` first                                             |
| `ENV_CHECK_FAILED`         | Check found an error                  | Read the names in the report and fix them                              |
| `ENV_UPGRADE_REQUIRED`     | Project predates 0.3.0                | Update the generated scripts from the current template                 |
| Deploy cannot decrypt      | Missing or wrong `AGE_KEY`            | Rerun `npx cf-stack env ci-key --yes`, reseal, push                    |
| Sealed env does not match  | Names changed without resealing       | Fix declarations, run `npm run env:seal`, push                         |
| Old secret still on Worker | Removal is local only                 | Delete the Worker secret in the Cloudflare dashboard                   |
| Values not visible locally | `.env` changed after start            | Restart `npm run dev`                                                  |

When a report contains a name you do not recognize, inspect `.env.example` and
`resources.json`. Do not print `.env` to debug it.

## Command map

| Task                              | Command                                                       |
| --------------------------------- | ------------------------------------------------------------- |
| Prepare env files and identity    | `npx cf-stack env init`                                       |
| Create an identity explicitly     | `npx cf-stack env keygen`                                     |
| Declare a server name             | `npx cf-stack add secret NAME`                                |
| Set a value                       | `npx cf-stack env set NAME`                                   |
| Set a value from a script         | `printf '%s\n' "$VALUE" \| npx cf-stack env set NAME --stdin` |
| Remove a name and its declaration | `npx cf-stack env unset NAME`                                 |
| Encrypt `.env`                    | `npm run env:seal`                                            |
| Restore `.env`                    | `npm run env:unseal`                                          |
| Check names, drift and leaks      | `npm run env:check`                                           |
| List names and scopes             | `npx cf-stack env show`                                       |
| Add the CI identity               | `npx cf-stack env ci-key --yes`                               |

`cf-stack env seal` works too; the npm script is the same operation. For a
public repository, every command that writes ciphertext requires
`--allow-public` explicitly.

## Security checklist

- Back up the private identity before the first seal.
- Never commit `.env` or paste its contents into an issue, chat or log.
- Commit `.env.age` and `.env.recipients` together so recipients stay in sync.
- Keep server values out of `VITE_*` names and client modules.
- Rotate a credential after removing a teammate or losing a key.
- Do not combine `.env.age` with `WORKER_SECRETS`; the deployment rejects it.
- Keep `AGE_KEY` in the production environment, never a repository secret.
- Treat `--allow-public` as a reviewed exception, not a default.

Related: [Environment and secrets](environment.md),
[CLI reference](cli.md), [Templates](templates.md), [Security](security.md).
