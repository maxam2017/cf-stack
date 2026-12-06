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

The CLI runner strips inherited bootstrap/Cloudflare tokens, age keys and key-file
paths, backend/R2 credentials and legacy Worker secrets by default. Callers must
explicitly pass credentials for the intended transport (for example cf's
`CLOUDFLARE_API_TOKEN`). gh authentication remains available to gh; this is not an
environment sandbox or an allowlist of every possible secret variable.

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

External Actions in the repository and generated workflows are pinned to full
commit SHAs. Checkouts do not persist Git credentials. Update pins through
reviewed changes; existing setup guards must follow the
[guard upgrade procedure](production-guard.md#upgrade-an-older-generated-project).

## Local file safety

Managed environment files and identities reject symbolic links, hard-linked
files and non-regular entries with `UNSAFE_PATH`, even when `--force` is supplied.
Writes use exclusive, restrictive-permission temporary files and atomic directory
entry replacement; they never truncate or chmod an existing destination path.
Plaintext temporaries stay under the ignored `.env.*` pattern. New-file
publication is exclusive, so a concurrent create is not silently overwritten.

Use a trusted project directory with no concurrent untrusted writers. A linked
immediate parent is refused, but Node's path-based filesystem APIs do not provide
a complete sandbox against an attacker able to replace ancestor directories with
the same operating-system privileges. This also does not promise forensic erasure
of replaced/deleted files.

## Repeatable security checks and release policy

- `npm run security:policy` checks local workflow pinning, shell-expression
  boundaries and mandatory publishing gates without accessing cloud accounts.
- `npm run security:check` runs dependency audits (repository, isolated tarball
  consumer and all four newly resolved template graphs), registry signature
  verification, Gitleaks history/current-tree/tarball scans, local SAST rules,
  package inventory and a clean consumer SBOM. Every advisory or scanner
  finding/error fails the gate; exceptions must be reviewed, not silently ignored.
- Scanner versions/checksums are pinned in `security/scanners.json`; Semgrep
  rules are committed in `security/semgrep.yml`. Install the specified Semgrep
  version and set `SEMGREP_BIN` if it is not on PATH. The runner downloads
  checksum-verified Gitleaks on macOS/Linux x64/ARM64.
- TypeScript `.mts` files are scanned through byte-identical `.ts` copies, with
  coverage assertions and positive rule-detection self-tests. Metrics are off;
  only sanitized metadata/locations and the SBOM are retained locally. Source is
  not submitted to a hosted analysis service. Rules are a focused baseline, not
  exhaustive cross-file vulnerability detection.
- The **Security** workflow runs for PRs, main, weekly schedules and manual
  requests. **Publish** depends on it and requests npm provenance. Unsupported
  source visibility/provenance configuration blocks publishing; there is no
  automatic downgrade or repository-visibility change.
- Configure branch protection to require **Security / scan**, review npm Trusted
  Publisher settings and retain the resulting evidence according to your team's
  policy. These account-side controls are not configured by local checks.

Scanning cannot certify absence of malware/vulnerabilities or security-team
approval. Dependency ranges, advisories and runner settings change; review the
exact release artifact and obtain human approval of the supported threat model.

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
