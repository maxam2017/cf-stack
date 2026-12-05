/**
 * Compile-only regression tests. Expected errors must stay errors: weakening a
 * module to `any` makes TypeScript report an unused @ts-expect-error directive.
 * Never execute this file: several calls deliberately violate public contracts.
 */
import { createManifest, withResource } from "../../typed/manifest.mjs";
import { createProject } from "../../typed/project.mjs";
import { main } from "../../typed/cli.mjs";
import { setValue } from "../../typed/env-commands.mjs";
import { parseEnv, sealEnv } from "../../typed/envfile.mjs";
import { setupProject } from "../../typed/setup.mjs";
import { withProductionLease } from "../../typed/production-lease.mjs";
import { verifyR2 } from "../../typed/r2.mjs";
import { run, parseResponse } from "../../typed/process.mjs";
import type { SetupJournal } from "../../typed/contracts.mjs";

const manifest = createManifest("typed-example");
withResource(manifest, "d1", "DB");
const values: Map<string, string> = parseEnv("NAME=example");
values.set("NAME", "updated");
// @ts-expect-error Resource bindings are strings, not numbers.
withResource(manifest, "d1", 42);
// @ts-expect-error Manifest resource kinds are a closed domain.
manifest.resources.DB = { type: "unknown-service", name: "typed-example-db" };
// @ts-expect-error Project creation needs a project name.
void createProject({ directory: "example" });
// @ts-expect-error Repeated resource options contain strings.
void createProject({ name: "typed-example", resources: [42] });
// @ts-expect-error argv must contain strings.
void main([42]);
// @ts-expect-error CLI success envelopes cannot report schema version 2.
void main([], { onResult: (result: { schemaVersion: 2 }) => result });
// @ts-expect-error Secret values must be strings, never arbitrary objects.
void setValue({ name: "API_KEY", value: { unexpected: true } });
// @ts-expect-error Standalone environment operations require a project root.
void sealEnv({});
// @ts-expect-error Remote-operation approval must be boolean.
void setupProject({ yes: "yes" });
// @ts-expect-error Mock subprocess transports must return the full result contract.
void setupProject({}, { run: async () => ({ code: 0 }) });
// @ts-expect-error Lease coordination requires an explicitly scoped configuration.
void withProductionLease({}, async () => {});
// @ts-expect-error State probes require credentials and an explicit target.
void verifyR2({ bucket: "example" });
// @ts-expect-error Subprocess input cannot be an arbitrary object.
void run("example", [], { input: { unexpected: true } });
const response = parseResponse("{}");
// @ts-expect-error Unspecified external JSON must be narrowed by its caller.
void response.result;
declare const journal: SetupJournal;
// @ts-expect-error A journal auth method is not a credential storage field.
journal.auth = { method: "oauth", token: "not-a-real-credential" };
journal.tokens.deploy = {
  name: "example",
  status: "pending",
  fingerprint: "example",
  // @ts-expect-error Token records must never persist token values.
  value: "not-a-real-credential",
};
