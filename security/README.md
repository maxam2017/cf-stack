# Security gate

Run `npm run security:policy` for offline workflow policy checks.

For the full gate, use a complete Git checkout and install the Semgrep version in
`scanners.json`, for example in an isolated Python environment:

```sh
python3 -m venv /path/to/security-tools
/path/to/security-tools/bin/python -m pip install semgrep==1.188.0
SEMGREP_BIN=/path/to/security-tools/bin/semgrep npm run security:check
```

The gate downloads checksum-pinned Gitleaks, runs local SAST rules, checks
dependency advisories and consumer registry signatures, scans history/current
files/the tarball for secrets, audits newly resolved template dependencies and
produces a consumer SBOM. It does not publish, access cloud accounts or submit
source to a hosted scanning service. macOS/Linux x64/ARM64 are supported for the
Gitleaks bootstrap; other platforms can use the Linux CI job.

All advisories, secret/SAST detections, skipped TypeScript modules and scanner
errors fail the gate. No automatic allowlists or severity exceptions are supplied.
Semgrep positive-detection self-tests guard against broken rules. `.mts` files are
copied byte-for-byte to `.ts` filenames for language detection. This focused rule
set complements, but does not replace, broader human or cross-file review.

Successful output identifies the temporary evidence directory. Archive its
sanitized `summary.json`, artifact inventory/digest, advisory/location summaries
and `sbom.cdx.json` under your team's retention rules. Do not upload raw scanner
source excerpts or secrets. Scanner files are not distributed with the CLI.

The reusable **Security** workflow gates publishing, and also runs for PRs, main
and weekly. Require **Security / scan** in branch protection separately. npm
Trusted Publishing and public source support for provenance must be checked by
an authorized owner; the workflow fails closed if provenance is unavailable.

Reviewed updates may change scanner pins and rules. Review Gitleaks release
checksums and upstream Action commits rather than copying unverified hashes.
Dependabot proposes npm/Actions updates; no updates are automatically merged.

See [runtime security boundaries](../docs/security.md),
[the initial assessment](assessment-2026-12-06.md), and the project's release
checklist. Local checks cannot certify security-team approval or absence of all
vulnerabilities.
