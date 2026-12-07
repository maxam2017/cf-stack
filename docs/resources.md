# Resources and migrations

For a complete local project, follow the [D1 notes API tutorial](d1-project.md).
This reference describes binding identity, resource declarations, and migrations.
See [how cf-stack works](how-it-works.md) for the ownership model.

## Code bindings are not Cloudflare resource names

| Resource       | Default code binding | Example physical resource name |
| -------------- | -------------------- | ------------------------------ |
| KV             | `env.CACHE`          | `my-service-kv-a3f82c`         |
| D1             | `env.DB`             | `my-service-d1-91be07`         |
| R2             | `env.FILES`          | `my-service-r2-c640ad`         |
| Durable Object | `env.COUNTERS`       | Worker class `Counters`        |

The wizard asks for the **binding used in your code**, not the physical name.
All resource types share the Worker's `env` namespace: KV and D1 cannot both
use `TEST`. Duplicate or invalid answers are rejected in place so you can
correct them without restarting. Defaults avoid names already in use.

New physical names use `{project-name}-{resource-type}-{6-hex-suffix}`. The
suffix is derived from the random project UUID, resource type and binding,
so an existing project's add preview and actual add use the same name.
The selected name is saved in `resources.json`; retries and deployments never
regenerate existing names. Legacy/custom names remain unchanged.

Durable Objects are different: `add do --binding COUNTERS` records a binding
and a Worker class name, not a Terraform resource. Set the class explicitly
with `--class-name Counters` when it differs from the PascalCase default.
Export that class from the Worker entrypoint. `cloudflare.config.ts` declares
its SQLite-backed export and binding; Cloudflare manages the namespace with the
Worker deployment. `cf-stack add` does not edit application source or create
the class for you.

Use `add ... --name custom-name` to override a physical name. Six characters
are not a uniqueness guarantee: collisions fail rather than adopting an
existing resource. State buckets keep the separate, stable `tfstate` naming.

## Resource configuration

The optional `project.template` field records `worker` or `web-app`; absent
means legacy worker. `web-app` reserves the `ASSETS` binding. Editing this
field does not convert application source files.

```json
{
  "$schema": "./resources.schema.json",
  "schemaVersion": 1,
  "project": {
    "name": "my-service",
    "id": "11111111-1111-4111-8111-111111111111",
    "visibility": "private"
  },
  "resources": {
    "DB": { "type": "d1", "name": "my-service-d1-91be07" },
    "CACHE": { "type": "kv", "name": "my-service-kv-a3f82c" },
    "COUNTERS": { "type": "do", "className": "Counters" }
  },
  "crons": ["*/5 * * * *"],
  "secrets": ["API_KEY"]
}
```

Keep the generated `project.id` stable. Terraform reads this JSON directly
with `for_each`; no generator runs in production. It outputs `cf_stack_bindings`.
The deployment script writes ignored binding IDs for `cloudflare.config.ts`.

`secrets` lists server-only names, never values. `add secret` and the
[environment workflow](environment.md) maintain it. Names are uppercase, cannot
start with `CF_STACK_` or `VITE_`, and cannot collide with a binding. Web
templates reserve `ASSETS`.

Binding keys are Terraform addresses: renaming a key can cause destruction.
Use Terraform state moves for intentional logical renames, after reviewing the
plan and making a private state backup.

## Adding a service

1. Run `add` or edit resources.json.
2. Inspect the diff and run `npm run check`.
3. If the new service changes permissions, run setup again. It delivers a new
   deployment token before revoking the previous one.
4. Commit and push main.

KV/D1/R2 are new Terraform resources. Durable Objects use Worker class exports
and are not provisioned by Terraform. Name collisions fail rather than becoming imports.
You may add custom `.tf` files; extend the output/config contract yourself.
Do not let two Terraform states manage the same resource.

## D1 schema changes

Add forward-only `.sql` files under `migrations/<BINDING>/`, for example:

```sql
-- migrations/DB/0001_create_items.sql
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);
```

```sh
npm run migrate:local
```

CI runs migrations after Terraform and before Worker publication. Multiple
databases have separate directories and migration history.

**Use expand/contract:** add compatible columns/tables, deploy code that uses
them, then remove obsolete schema in a later explicitly reviewed change.
Never edit an applied migration.

Terraform's delete guard cannot prove SQL safe. A migration may succeed while
the Worker deployment fails; the old Worker will still need a compatible schema.
No automatic rollback is promised. Consult Cloudflare D1 Time Travel/export
documentation and test restoration before destructive migrations.

## Existing resources

There is no automatic adoption/import UI in V1. Advanced users may declare a
custom resource, import it deliberately into this backend, and extend bindings.
First confirm ownership by another state, obtain a backup, run an import/plan,
and ensure it produces no unexpected delete/replace operations.
