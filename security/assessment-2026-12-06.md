# cf-stack security assessment — 2026-12-06

This document preserves the **pre-remediation baseline**. See the
[remediation follow-up](remediation-2026-12-06.md) for fixes and current
verification results; the original findings and artifact digest below are
historical evidence, not the patched package's current status.

## Decision

**Not ready for an unconditional security sign-off.** Dependency and secret
scans passed, but two locally reproduced implementation weaknesses and
supply-chain hardening gaps remain open. No security-team checklist or exception
policy was supplied, so this assessment does not certify organizational compliance.

- Reviewed commit: `92cddda49d9a704dd0c2937f85754817cc562da5`.
- Artifact: locally packed `cf-stack@0.3.0`, 64 files.
- Artifact SHA-256: `93a13adb363d1be5655160a96a5b45e44bb2e3501898e38e6c20ef9821f9b035`.
- This is **not** an assessment of the existing npm registry artifact with the
  same version number. It assesses the package built from the commit above.
- No cloud resources, account settings, remote repositories or publications were
  created or changed. Reproductions used temporary local files and synthetic input.
- Severity labels below are provisional review judgments, not CVSS scores or a
  substitute for the team's threat model.

## Automated evidence

| Check                                                   | Result                                                                                    |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `npm audit --json` on repository dependency graph       | 0 known advisories, including development dependencies                                    |
| Clean tarball consumer install, scripts disabled        | 0 known advisories                                                                        |
| Four freshly generated template dependency graphs       | worker/backend/frontend/fullstack: 0 known advisories each                                |
| `npm audit signatures`, repository installation         | 181 registry signatures and 73 attestations verified                                      |
| `npm audit signatures`, isolated consumer               | 41 registry signatures and 20 attestations verified                                       |
| Gitleaks 8.30.1, all local Git refs                     | 0 detections; 23 commits, repository is not shallow                                       |
| Gitleaks 8.30.1, extracted local npm artifact           | 0 detections                                                                              |
| Semgrep CE 1.188.0, JavaScript/TypeScript/Actions rules | 31 repository files scanned; 16 mutable-action-tag warnings                               |
| Additional Semgrep TypeScript source scan               | All 14 CLI source modules scanned; 0 detections or scan errors                            |
| Artifact inventory                                      | No detected sensitive paths, private-key/state/plan files, or TypeScript source directory |
| Clean consumer CycloneDX 1.5 SBOM                       | 42 components; declared licenses: Apache-2.0, MIT, BSD-3-Clause, 0BSD, ISC                |

The existing correctness suite passed 98/98 tests, type/lint/format checks and
the docs build. Generated-project and packed-package smoke tests passed for all
four templates using local builds and validation, without cloud API operations.
These passes do not negate the security findings: the separate reproductions
exercised cases not blocked by the existing tests.

Semgrep did not recognize `.mts` source paths in its initial scan. The additional
scan used byte-identical copies with `.ts` filenames, verified before scanning;
it must not be omitted when reproducing these results. Rulesets were
`p/javascript`, `p/typescript`, and `p/github-actions`. Metrics and version
telemetry were disabled; no source was submitted to a hosted analysis service.
This is community, predominantly single-file analysis—not cross-file proof.

Gitleaks ran with `--redact=100`; retained summaries contain rule IDs and
locations, not matched values. Its downloaded macOS ARM64 release archive was
verified against SHA-256
`b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5`.
Git coverage is limited to refs and history available locally.

Template dependency scans resolved new lockfiles in scratch directories using
`npm install --package-lock-only --ignore-scripts`; they did not execute template
installation scripts. Dependency ranges may resolve differently in the future.
Registry signatures and attestations do not prove that package code is benign.
The locally built cf-stack tarball itself was identified by its digest, not
claimed to have a registry attestation.

The first checkout-based SBOM contained extraneous local packages. It was
discarded for consumer/license conclusions; the final SBOM came from an isolated
tarball installation. Declared license metadata is not legal approval.

## Open implementation findings

### SEC-01 — Environment-file writes follow symbolic links

**Provisional severity: Medium. Confirmed locally.**

Locations:

- `src/envfile.mts:310`: seal writes `.env.age` without rejecting an existing link.
- `src/envfile.mts:312`: metadata output uses the same unrestricted write pattern.
- `src/envfile.mts:342–359`: forced unseal skips the existing-file check, writes
  through `.env`, then changes permissions through that path.
- Related write paths worth hardening: `.env.recipients` and `.env.example` in
  `src/env-commands.mts`.

Reproduction confirmed that a project `.env.age` link overwrote an unrelated
temporary file outside the project. A separate forced-unseal reproduction
confirmed the same behavior for a project `.env` link. No real credentials or
non-test files were used.

Impact: unintended file overwrite and, for unseal, potential disclosure of
decrypted plaintext to a destination selected by the link creator. This requires
control over a project path or a concurrent local writer; it is not demonstrated
as unauthenticated remote execution. The documented trusted-repository boundary
reduces exposure but does not prevent accidental or malicious links.

Recommended acceptance criteria:

- Reject links and non-regular destinations even with `--force`.
- Use no-follow, restrictive-permission file handles or carefully designed
  same-directory atomic replacement; a separate `lstat` alone leaves a race.
- Review linked parent directories and hard-link behavior against the supported
  local-attacker threat model.
- Add tests for all managed environment outputs and verify external targets
  remain unchanged. Preserve mode 0600 for plaintext/identity material.
- Rebuild and verify the standalone generated environment module as well as CLI
  commands. Existing generated projects need an explicit, reviewed update.

### SEC-02 — Bootstrap credential inherited by unrelated subprocesses

**Provisional severity: Medium. Confirmed locally.**

Locations:

- `src/process.mts:28–32`: every subprocess inherits `process.env` before overrides.
- `src/setup.mts:221–258`: cf receives an explicit credential environment, but
  unrelated gh/git/Terraform invocations still inherit the parent environment.
- `docs/security.md:6–8` describes a narrower credential boundary.

A synthetic `CF_STACK_BOOTSTRAP_TOKEN` marker was placed in the current process
environment. A non-cf Node child launched through the production `run()` helper
observed it. Only the boolean observation was reported.

Impact: tools, wrappers and hooks outside the intended cf transport can read a
high-privilege bootstrap credential. No actual exfiltration or malicious dependency
was demonstrated. The trust boundary is broader than documented.

Recommended acceptance criteria:

- Explicitly remove bootstrap credential variables from subprocess defaults.
- Pass the required credential only to approved cf invocations; preserve gh
  authentication without exposing Cloudflare credentials to gh/git/build tools.
- Cover both `CF_STACK_BOOTSTRAP_TOKEN` and the supported
  `CLOUDFLARE_API_TOKEN` fallback in tests.
- Test actual child environments, not only the options passed to mocked transports.
- Review inherited age identities and deployment/backend credentials at other
  subprocess boundaries. Document intended exceptions.

## Supply-chain and policy gaps

### SEC-03 — Actions use mutable tags

**Provisional severity: Medium hardening gap. 16 scanner findings.**

All six workflows in `.github/workflows/` and
`templates/worker/.github/workflows/` contain actions referenced by mutable
version tags rather than full commit SHAs. A moved/compromised upstream tag can
change executed CI code, including in publishing and credentialed deployment jobs.
This is not evidence that any referenced action is currently compromised.

Pin reviewed action commits and automate reviewed updates. Changes to the
production guard must respect its exact-match protocol and documented upgrade
path; do not silently edit existing remote project workflows.

### SEC-04 — Publishing provenance explicitly disabled

**Policy-dependent release blocker.**

`.github/workflows/publish.yml:57` sets `NPM_CONFIG_PROVENANCE: "false"`.
Successful dependency attestations above do not establish provenance for this
project's release artifact.

Determine whether the source visibility and publishing setup support npm
provenance/trusted publishing. Enable the required release attestation, or obtain
an explicit security-team exception with an alternative verified release process.
Do not infer approval to change repository visibility or publish a release.

### SEC-05 — Security checks are not continuous release gates

**Policy-dependent gap.**

Current CI runs correctness, formatting, type and package smoke checks, but does
not enforce dependency advisory, secret or SAST policies. A one-time scan expires
as code, advisories and semver-resolved dependencies change.

Agree on severity thresholds, false-positive/exception handling, tool and rule
pinning, scheduled rescans, release artifacts, and incident reporting. Check
organization branch protection, reviewer requirements, environment approval and
npm publishing controls separately; they were not queried in this assessment.

## Evidence location and reproduction

Machine-readable, sanitized summaries, isolated dependency lockfiles, consumer
SBOM and the local tarball were retained outside the repository in:

```text
/private/var/folders/z2/c7zr0zcd0j79f_sz24nwcl8r0000gn/T/opencode/cf-stack-security.Y8PtOM/
```

The directory also contains `run-scans.py`, `dependencies.py` and `reproduce.mjs`.
The latter prints only confirmation messages and removes its temporary project
and synthetic key material. These are assessment artifacts, not production code
or permanent CI tooling. Temporary evidence needs archiving by the team if it is
required for long-term audit retention.

## Sign-off prerequisites

1. Fix SEC-01 and SEC-02; demonstrate failing-then-passing regression coverage.
2. Resolve SEC-03 and the SEC-04/SEC-05 policy requirements or approve exceptions.
3. Re-run checks against the exact release tarball and final dependency graph.
4. Obtain the team's checklist, supported deployment threat model, allowed
   licenses, advisory thresholds, provenance requirements and evidence-retention
   rules; map each requirement to evidence and an accountable reviewer.
5. Have the security team review and accept the remaining risks.

No cloud penetration test, credentialed integration test, third-party source
audit, malware-proof guarantee or organizational security approval is claimed.
