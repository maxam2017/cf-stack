# Security remediation — 2026-12-06

Scope: local working-tree changes based on
`92cddda49d9a704dd0c2937f85754817cc562da5`, addressing the
[initial assessment](assessment-2026-12-06.md). No push, publication, remote
workflow update or account-side configuration change was performed.

## Finding status

| Finding                                | Local remediation                                                                                                                                              | Verification / remaining work                                                                                         |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| SEC-01: linked environment outputs     | Reject symlinks, hardlinks, non-regular entries and linked immediate parents; exclusive private temporary inodes and atomic replacement/no-clobber publication | CLI and generated standalone regressions pass; external test files unchanged; `--force` cannot bypass checks          |
| SEC-02: inherited bootstrap credential | Default runner/standalone git/build environments strip known cloud/backend/age credentials; only explicit transport overrides restore credentials              | Real child-process test passes for bootstrap and fallback token variables, age/backend keys and explicit cf overrides |
| SEC-03: mutable Actions                | All 18 external action references SHA-pinned; Git credentials not persisted by checkout                                                                        | Offline policy passes; broad community Actions scan now has 0 findings                                                |
| SEC-04: disabled provenance            | Publish explicitly requests `--provenance`, requires the Security workflow, and does not silently downgrade                                                    | Configuration verified locally; successful hosted publication/attestation and npm account settings remain unverified  |
| SEC-05: no continuous gate             | Reusable PR/main/weekly security workflow; pinned scanners/checksums/local rules, advisory/signature/secret/SAST/package checks and SBOM                       | Full local gate passes; an authorized owner must require the check in branch protection and approve team policy       |

File operations also protect `.env.example`, recipients, metadata and age
identities; `add secret` validates the example path before modifying the manifest.
The executable maps standalone environment errors to the public CLI error
envelope (`UNSAFE_PATH`, exit 6). Values are not added to diagnostics.

The temporary-file strategy does not sandbox same-privilege attackers able to
replace ancestor directories. It does not promise forensic erasure. See
[documented runtime boundaries](../docs/security.md).

## Regression evidence

Before the fixes, the initial new security suite failed 17 tests/subtests,
including the original seal/unseal reproduction and bootstrap inheritance.
After remediation:

- `npm test`: **121 passed, 0 failed** (105 top-level tests plus 16 subtests).
- `npm run check`: strict types and compile-only type regression tests, ESLint,
  Prettier and syntax checks passed.
- `npm run docs:build`: both languages and version snapshots built.
- `npm run test:package`: packed CLI and all four independent templates passed.
- `npm run test:template`: all four templates passed independent build,
  Terraform validation, emulated storage, routing/HMR where applicable and
  deployment dry-run checks. No live cloud integration is claimed.

The security tests cover linked outputs, forced unseal, non-clobbering concurrent
creates, permissions, cleanup, linked parents/non-regular targets, CLI error
classification, standalone generated scripts and tampering with release policy.
Existing production-guard tests explicitly reject an older tag-based checkout.

## Final local security gate

`npm run security:check` passed with Semgrep CE 1.188.0 and checksum-verified
Gitleaks 8.30.1:

- 19 pinned/local workflow action references passed offline policy checks.
- Repository, isolated consumer and all four template dependency audits:
  **0 known advisories**.
- History, current-tree and actual tarball secret scans: **0 detections**.
- Five local SAST policies passed positive-detection self-tests.
- Local SAST: **0 findings/errors**, all **14 TypeScript modules** included via
  byte-identical `.ts` filenames; 40 files scanned in total.
- Isolated consumer registry signatures verified and CycloneDX SBOM produced.
- Actual local npm tarball inventory: **64 files**, no sensitive-path findings.

Patched local tarball SHA-256:

```text
38f5eb1820f29a5aa127727adae641ae510f935b8f2e47ec0e6b3c93bc329edb
```

Final nonsecret evidence directory:

```text
/private/var/folders/z2/c7zr0zcd0j79f_sz24nwcl8r0000gn/T/cf-stack-security-iH3BVY/
```

A supplemental Semgrep run using community `p/javascript`, `p/typescript` and
`p/github-actions` rules also completed with **0 findings/errors** across 36
repository files plus 14 normalized TypeScript source files. Those remote
community rules are supplementary—not the pinned local CI policy.

The package version remains 0.3.0; the registry's existing artifact has not been
replaced or assessed as the patched artifact. Prepare a separately authorized
versioned release and repeat the gate against that exact release.

## Upgrade and approval requirements

- Existing generated projects are **not** silently changed. Review/copy the
  current standalone `scripts/env.mjs` and `scripts/deploy.mjs` together.
- Update tag-based guard workflows through the documented manual
  [production-guard upgrade](../docs/production-guard.md#upgrade-an-older-generated-project)
  before rotating credentials. Exact protocol validation is not weakened.
- Configure **Security / scan** as a required branch check, verify Trusted
  Publisher/provenance support and retain evidence under the team's rules.
  These settings were not queried or modified.
- Team sign-off, legal/license approval, broader penetration/cross-file review,
  incident-response policy and any risk exceptions still require the designated
  reviewers. Passing automated gates is not organizational security certification.
