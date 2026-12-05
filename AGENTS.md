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
- CLI implementation lives in `typed/*.mts` under strict TypeScript. `src/*.mjs`
  only preserves import compatibility; `dist/` is compiled output, not source.
- Generated projects copy compiled standalone manifest/env modules. Never copy
  compatibility re-exports or introduce an import back into the CLI.
