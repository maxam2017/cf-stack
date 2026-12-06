# cf-stack development

This repository contains a public CLI, an independent Worker template and a
static documentation site. Review README.md and docs/agents.md.

- Run `npm test`, `npm run check`, `npm run docs:build` before delivery.
- Smoke-test a generated project and the packed npm artifact, not just source.
- Keep stdout JSON stable; diagnostics/progress go to stderr.
- Never include secret input/output in errors, journal files or test reports.
- Preview/status/doctor must not access cloud accounts or mutate cloud resources.
- Cloud account/repo creation, token issuance, push, docs/npm publication and
  destructive operations need explicit target/scope authorization.
- Local tests mock cloud transports. Do not describe them as live integration.
- Generated projects must build/deploy without cf-stack installed.
- `resources.json` is the standard resource source; don't rewrite custom .tf.
- Update documentation and tests for every CLI/ownership/recovery contract change.
- CLI implementation lives in `src/*.mts` under strict TypeScript; `dist/` is
  compiled output, not source. Runtime tests and scripts import from `dist/`.
- Generated projects copy compiled standalone manifest/env modules. Never copy
  source files or introduce an import back into the CLI.
- Managed env/identity writes must use the standalone module's atomic/no-follow
  helpers; `--force` must not bypass link/non-regular-file rejection.
- Subprocesses must not inherit cloud credentials implicitly. Pass only the
  intended transport credentials explicitly; never relax the production guard.
- External Actions must be SHA-pinned. Security scans must include `.mts`
  normalization, redact findings and fail closed on scanner errors.
