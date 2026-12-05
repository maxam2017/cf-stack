# Security and costs

## Credential boundaries

- The cf OAuth/refresh token stays in cf's local keychain-backed storage.
- The bootstrap token is read from `CF_STACK_BOOTSTRAP_TOKEN` (or
  `CLOUDFLARE_API_TOKEN`) for the setup process, passed only to cf subprocesses,
  and never persisted, logged or returned.
- Account API token creation needs Account API Tokens: Edit; cf OAuth may not
  grant it. Global API keys are refused.
- Each project has its own API tokens, allowing separate attribution/revocation.
- The R2 state token is restricted to that project's bucket.
- Deployment management permissions are often **account-scoped**. Separate
  tokens do not guarantee cross-project isolation.
- Using application R2 requires broader R2 management rights; that token may
  also reach other account buckets, including state buckets.
- No API token values are persisted in setup journals, Terraform config/state,
  command-line arguments or JSON diagnostics.

Secrets are uploaded to GitHub environment secrets using stdin. Setup's
subprocess runner captures and withholds potentially sensitive failure output.
Worker application secrets are separate from deployment credentials.

Application values use the [environment workflow](environment.md): the
plaintext `.env` stays local (mode 0600), committed `.env.age` is age ciphertext,
and `.env.recipients` is public. The private identity is never committed.
Deployment decrypts only in the runner, passes server values through a mode-0600
JSON file, and fails if a server value appears in build output. Public
repositories are refused by default because ciphertext, key names, recipients
and old commits remain readable forever.

JSON is a machine protocol, not a secret transport. Do not put credentials
into flags or resources.json.

## GitHub Actions

PR checks do not receive production credentials. Production environment branch
policy permits main only; deployment concurrency does not cancel an in-progress
apply. Deploy and the setup guard share a queued `production` concurrency group,
so credential rotation cannot overlap a deployment that has loaded environment
secrets. Direct writers outside those workflows are not serialized. Changes to
code/workflows still require a trusted repository writer.

The production deployment step receives credentials; normal tests/build checks
do not. The authenticated deploy script removes provider/backend/Worker secret
values from the build subprocess environment.

No state, plan or temporary secret files are uploaded as artifacts.
Temporary Worker secret and Terraform plan files are deleted in `finally`.
This does not guarantee forensic erasure from a machine's storage.

## Costs

No automatic subscriptions or plan upgrades. R2 must already be enabled.
The R2 free allowance is account-wide, not a guaranteed zero-spend cap.
Application storage/operations and GitHub private-repo Actions usage can cost
money. Resource creation summarizes the selected scope and warnings.

The state bucket uses Standard storage, remains private by default and gets no
automatic deletion lifecycle. Monitor usage and protect state backups.

## Not a security sandbox

The CLI executes tools/configuration from the project. Run setup only in a
trusted repo after reviewing changes. Do not run credentialed setup on an
untrusted pull request. An agent's `--yes` means the scope was already authorized;
it does not replace human policy or make arbitrary code safe.

## Upstream references

cf-stack is not affiliated with Cloudflare.

- [Account token provisioning](https://developers.cloudflare.com/changelog/2026-10-01-account-api-token-provisioning/)
- [R2 token derivation/scoping](https://developers.cloudflare.com/r2/api/tokens/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [GitHub environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
- [cf deployment behavior](https://developers.cloudflare.com/cf/projects/)
