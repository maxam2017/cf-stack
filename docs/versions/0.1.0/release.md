# Release checklist

## Local release checks

```sh
npm ci
npm run check
npm test
npm run test:template
npm run test:package
npm run docs:build
npm pack --dry-run
```

Generate an isolated Worker with KV, D1, R2 and Cron; install dependencies,
run npm checks, and run Terraform `init -backend=false` plus `validate`.
Also verify an empty-resource project.

Test the npm tarball, not just source checkout: template `.github` workflows,
dotfiles, scripts, schema and CLI executable must be included.

## Live verification checklist

Setup, deployment, environment secrets and repository metadata have been
verified with a live Cloudflare account and public and private GitHub
repositories. Cron triggers, remote D1 migrations, concurrent backend lock
contention and deployment/credential-rotation overlap remain unverified live.
Local tests use mocked cloud transports and do not replace these checks.

Use a disposable, explicitly approved account/repo/resource scope.
Do not reuse production secrets to make tests convenient.

- A bootstrap credential with Account API Tokens: Edit can create the required
  account-owned tokens with selected service permissions.
- Derived bucket-scoped R2 credentials can read/write state and lock objects.
- A second real Terraform client cannot acquire an already-held backend lock.
- Production environment secrets/variables and main branch restriction work,
  including a private repository whose plan is not reported by `gh`.
- After the first verified deployment, the repository website contains the
  workers.dev URL and the `cf-stack-<project UUID>` description records
  ownership.
- `queue: max` is accepted by both workflows and a setup guard dispatches,
  holds, and cancels only its own nonce-identified run.
- A deployment started during credential rotation waits instead of loading old
  or half-replaced environment secrets; a queued guard does the same.
- Empty-repository bootstrap refuses to proceed when main appears mid-setup.
- A generated main push provisions KV/D1/R2 and publishes via `--no-provision`.
- The account's Workers plan permits the requested cron triggers (Free is
  limited to five per account); the failure path retains resources and resumes.
- D1 migrations reach the expected database and local/remote IDs don't mix.
- /health returns the expected project UUID and exact commit SHA.
- Failure after bucket/token/secret creation resumes without duplicate resources.
- Delete and both replacement orders fail automatic deployment.
- The explicitly confirmed manual workflow permits only the reviewed run.
- Public Free and private repositories whose plan is not reported by `gh` are
  exercised.
- Retire test resources/tokens explicitly after retaining necessary evidence.

## Publish npm

Confirm ownership/availability of `cf-stack`; a registry 404 does not reserve a
name. Publishing runs from the **Publish** workflow, never from a pull request
or local test. Trigger it manually or push a matching `v<version>` tag. The
workflow verifies that a tag matches `package.json`, tests the packed tarball,
and skips versions the registry already has.

Publishing uses npm Trusted Publishing (OIDC), not an `NPM_TOKEN` secret.
The workflow installs npm 12.2.3 and requests `id-token: write`.
For a new package, bootstrap a staged version using a local npm login:

```sh
npx --yes npm@12.2.3 stage publish --access public
```

Staging creates the package without making it installable. Configure its npm
Trusted Publisher as GitHub Actions, owner `maxam2017`, repository `cf-stack`,
workflow `publish.yml`, no environment, and allow direct `npm publish`.
Approve the staged version through npm with human 2FA. Pending staged versions
reserve their version number, so do not dispatch a direct publish of that same
version before approval. Subsequent versions publish from CI using OIDC.
The source repository and npm package are public. The workflow currently
disables provenance, as it was configured while the source repository was
private. A newly configured trusted publisher must
complete its first publish within two days.

The package has no postinstall hook. Generated projects do not depend on it.

## Publish docs

The static builder creates `docs/dist`, including a version snapshot.
Configure GitHub Pages to use Actions and run the **Docs** workflow. The default
base path is `/cf-stack/`; override `DOCS_BASE` for another location.

The documentation is published at `https://maxam2017.github.io/cf-stack/`.
Keep old version snapshots when deploying future releases and
update package/documentation URLs if the repository owner changes.
