/**
 * Approved remote setup orchestration with resumable, nonsecret ownership data.
 * Preview stays local; execution must retain target identity across retries.
 */
import { access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { loadProject } from "./project.mjs";
import { readJson } from "./files.mjs";
import { run } from "./process.mjs";
import { verifyR2 } from "./r2.mjs";
import { StackError, requireValue } from "./errors.mjs";
import type { Manifest } from "./manifest.mjs";
import { REPO_PATTERN, type SetupJournal } from "./contracts.mjs";
import { runSetupRuntime } from "./setup-runtime.mjs";
export { CF_VERSION, resolvePermissions } from "./setup-shared.mjs";

export interface SetupOptions {
  directory?: string;
  account?: string;
  repo?: string;
  deploy?: boolean;
  staging?: boolean;
  dryRun?: boolean;
  yes?: boolean;
}
export interface SetupDependencies {
  run?: typeof run;
  verifyR2?: typeof verifyR2;
  fetch?: typeof fetch;
  progress?: (step: string) => void;
  bootstrapToken?: string;
  delay?: (milliseconds: number) => Promise<unknown>;
  leaseClock?: () => number;
  now?: () => number;
}
export interface SetupPlan {
  directory: string;
  projectId: string;
  account: string;
  repo: string;
  bucket: string;
  visibility: Manifest["project"]["visibility"];
  permissions: string[];
  deploy: boolean;
  envSealed: boolean;
  steps: string[];
  warnings: string[];
  staging?: { productionAccount: string; worker: string; sharedAccount: boolean };
}
export function deploymentPermissions(manifest: Manifest) {
  const permissions = ["Workers Scripts Write", "Account Settings Read"];
  const types = new Set(Object.values(manifest.resources).map((resource) => resource.type));
  if (types.has("kv")) permissions.push("Workers KV Storage Write");
  if (types.has("d1")) permissions.push("D1 Write");
  if (types.has("r2")) permissions.push("Workers R2 Storage Write");
  return permissions;
}

/**
 * Local-only preview: derive scope from the manifest and nonsecret journal.
 * Never add authentication or remote probes here; preview must remain offline.
 */
export async function setupPlan({
  directory = process.cwd(),
  account,
  repo,
  deploy = false,
  staging = false,
}: SetupOptions): Promise<SetupPlan> {
  const root = resolve(directory);
  const manifest = await loadProject(root);
  const production = await readJson<SetupJournal>(join(root, ".cf-stack/setup.json"));
  const saved = staging
    ? await readJson<SetupJournal>(join(root, ".cf-stack/staging-setup.json"))
    : production;
  if (staging) {
    requireValue(!deploy, "setup --staging configures staging; deploy from the staging workflow.");
    requireValue(
      production?.projectId === manifest.project.id && production.steps.variables,
      "Complete production setup in this checkout before running setup --staging.",
    );
    requireValue(
      !repo || repo === production.repo,
      "Staging uses the existing production repository.",
    );
    requireValue(
      await access(join(root, ".github/workflows/staging.yml")).then(
        () => true,
        () => false,
      ),
      "This project does not include the staging workflow. Add the current staging template first.",
    );
    repo ??= production.repo;
  }
  account ??= saved?.account;
  repo ??= saved?.repo;
  requireValue(
    account && /^[a-f0-9]{32}$/.test(account),
    "setup requires a Cloudflare --account ID (32 lowercase hex characters)",
  );
  requireValue(repo && REPO_PATTERN.test(repo), "setup requires --repo owner/name");
  const suffix = manifest.project.id.slice(0, 8);
  const bucket = `${manifest.project.name}-${staging ? "staging-" : ""}tfstate-${suffix}`;
  const envSealed = await access(join(root, ".env.age")).then(
    () => true,
    () => false,
  );
  const targets = {
    projectId: manifest.project.id,
    account,
    repo,
    bucket,
    visibility: manifest.project.visibility,
  };
  if (
    saved &&
    Object.entries(targets).some(([key, value]) => saved[key as keyof typeof targets] !== value)
  ) {
    throw new StackError(
      "SETUP_TARGET_CHANGED",
      "Setup journal belongs to different targets. Refusing to retarget credentials or adopt resources. Follow the recovery guide.",
      { exitCode: 3 },
    );
  }
  const plan = {
    directory: root,
    ...targets,
    permissions: deploymentPermissions(manifest),
    deploy,
    envSealed,
    steps: [
      "Check pinned cf, Terraform, GitHub authentication and environment support",
      `Create/verify owned GitHub repository ${repo} (${targets.visibility})`,
      "Acquire the shared production guard on existing main before changing credentials",
      "Configure production environment restricted to main",
      `Create/verify owned private Standard R2 bucket ${bucket}`,
      "Create per-project tokens; verify R2 read/write and conditional locking",
      "Send credentials via stdin to production environment secrets",
      ...(deploy
        ? [
            "Create the initial main commit only if no commit exists, push, wait for Deploy and verify /health",
          ]
        : []),
    ],
    warnings: [
      "Deployment permissions may affect other resources in the selected account.",
      "R2 must already be enabled; free allowance is not a spending cap.",
      "State bucket and credentials are retained on failure; setup is resumable.",
      "Credentials are not stored in the local setup journal.",
      "Account API token creation needs Account API Tokens: Edit. If OAuth login does not grant it, set CF_STACK_BOOTSTRAP_TOKEN.",
      "The production guard uses Actions minutes. Running guards expire; interrupted queued guards may need recovery/cancellation.",
      ...(envSealed
        ? [
            "`.env.age` is present. Set the production AGE_KEY secret with `cf-stack env ci-key --yes` before the first deployment.",
          ]
        : []),
    ],
  };
  if (!staging || !production) return plan;
  const sharedAccount = account === production.account;
  return {
    ...plan,
    envSealed: false,
    staging: {
      productionAccount: production.account,
      worker: `${manifest.project.name}-staging-${suffix}`,
      sharedAccount,
    },
    steps: [
      "Verify the existing project repository and the staging workflow on main",
      "Configure the staging environment restricted to main",
      `Create/verify owned private Standard R2 bucket ${bucket}`,
      "Create staging-specific credentials and verify R2 locking",
      "Set staging environment secrets and variables, then enable staging",
    ],
    warnings: [
      "R2 and workers.dev must already be enabled in the selected account.",
      ...(sharedAccount
        ? [
            "Staging shares the production Cloudflare account and quotas, but uses a different Worker, state, and managed resources.",
            "Deployment credentials are account-scoped and can affect production. Deploy only reviewed code.",
          ]
        : []),
      "This does not deploy or set application values. Configure STAGING_APP_VALUES separately if required.",
      "Setup retains resources on failure. Enabled staging cannot have its credentials replaced by setup.",
    ],
  };
}

export async function setupProject(options: SetupOptions, dependencies: SetupDependencies = {}) {
  const plan = await setupPlan(options);
  if (options.dryRun) return { ...plan, dryRun: true, remoteChanges: false };
  if (!options.yes)
    throw new StackError(
      "CONFIRMATION_REQUIRED",
      plan.staging
        ? "Review setup --staging --dry-run, then pass --yes to approve staging setup."
        : "Review setup --dry-run, then pass --yes to approve these remote operations. Initial commit/push also requires --deploy.",
      {
        exitCode: 6,
        details: { plan },
        guide: "agents",
      },
    );
  return runSetupRuntime(plan, options, dependencies);
}
