import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

// No production environment, cloud credentials, or API calls in this workflow.
// Keep the duration in sync with src/production-lease.mjs in cf-stack.
const HOLD_MS = 25 * 60_000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const manifest = JSON.parse(await readFile(new URL("../resources.json", import.meta.url), "utf8"));
if (
  process.env.GITHUB_REF !== "refs/heads/main" ||
  !uuid.test(process.env.CF_STACK_LEASE_ID ?? "") ||
  !uuid.test(process.env.CF_STACK_PROJECT_ID ?? "") ||
  manifest.project?.id !== process.env.CF_STACK_PROJECT_ID
) {
  throw new Error("Invalid setup lease identity or branch. No lock was granted.");
}
if (!process.argv.includes("--check")) {
  console.log("Holding production concurrency for cf-stack setup. No cloud secrets are loaded.");
  console.log("Do not cancel this run while setup is active. Automatic release after 25 minutes.");
  await delay(HOLD_MS);
}
