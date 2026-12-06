- [x] Read the poteto-mode Principles section and applicable principle skills.
- [x] Frame scope, done predicate, blockers, and rigor.
- [x] Check existing DO tooling, manifests, generated artifacts, and tests.
- [x] Record the pre-change baseline.
- [x] Set the data shape and DO deployment owner.
- [x] Add DO resource contract and CLI support.
- [x] Add DO binding and export configuration.
- [x] Add step-by-step Cache API tutorials in English and zh-TW.
- [x] Add contract and generated-project tests.
- [x] Run repository-required tests, checks, docs build, and artifact smoke tests.
- [x] Inspect final diff and audit decision trail.

Blocking first steps: inspect cf config API and deployed DO lifecycle before fixing the resource contract.
Independent workstreams: n/a, implementation shares the manifest and template contract; delegation is disabled by the session instructions.
Shared mutable state: one owner modifies the checkout; preserve the pre-existing .audit/cli-refactor.todo.md.
Smallest safe decomposition: one owner for DO contract, generated bindings, docs, and tests so the resource shape stays consistent.

Done predicate: `cf-stack create/add do` produces a validated stable `resources.json` entry, generated Env and cf config declare an SQLite DO binding/export, template and CLI tests prove this without cloud access, and a generated project passes its real build/smoke checks. Cache API tutorial pages build in English and zh-TW and show complete cache-aside/origin examples plus use-case boundaries.
Scope: approximately 15-20 files across manifest/CLI generation, template config/types, tests, docs and generated docs navigation. Rigor is high because a wrong DO identity or export lifecycle can create a new namespace or fail deployment.
External gate: no live Cloudflare deployment is authorized. Local config/build tests are the stand-in and must not be called live integration.

skip: no live Cloudflare deploy; it needs explicit account, repo, and deployment authorization, and local tests must not be described as live integration.
skip: no independent subagent audit; the session forbids spawning subagents unless the user or applicable instructions explicitly ask.
