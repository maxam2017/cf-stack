/**
 * Approved remote setup orchestration with resumable, nonsecret ownership data.
 * Preview stays local; execution must retain target identity across retries.
 */
import { createHash, randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { loadProject } from "./project.mjs";
import { atomicJson, readJson, withLock } from "./files.mjs";
import { run, parseResponse, resultArray } from "./process.mjs";
import { verifyR2 } from "./r2.mjs";
import { StackError, requireValue } from "./errors.mjs";
import { withProductionLease } from "./production-lease.mjs";
import type { Manifest } from "./manifest.mjs";
import type { PermissionGroup, SetupJournal } from "./contracts.mjs";
import type { RunOptions } from "./process.mjs";

export interface SetupOptions {
  directory?: string;
  account?: string;
  repo?: string;
  deploy?: boolean;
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
interface RemoteToken {
  id: string;
  name: string;
  status?: string;
}
interface CreatedToken {
  id: string;
  value: string;
}
interface GitHubItem {
  name: string;
  type?: string;
}
interface Repository {
  topics?: string[];
  description?: string;
  private: boolean;
  homepage?: string;
}
interface DeployRun {
  databaseId: number;
  status: string;
  conclusion?: string;
  url: string;
  headSha: string;
}

export const CF_VERSION = "1.0.0-rc.7";
export function deploymentPermissions(manifest: Manifest) {
  const permissions = ["Workers Scripts Write", "Account Settings Read"];
  const types = new Set(Object.values(manifest.resources).map((resource) => resource.type));
  if (types.has("kv")) permissions.push("Workers KV Storage Write");
  if (types.has("d1")) permissions.push("D1 Write");
  if (types.has("r2")) permissions.push("Workers R2 Storage Write");
  return permissions;
}

export function resolvePermissions(groups: PermissionGroup[], names: string[]) {
  return names.map((name) => {
    // Prefer a selectable group, but do not reject a known group solely because
    // Cloudflare marks it non-selectable. Some required baseline groups (for
    // example Account Settings Read) are accepted by account-token creation
    // even though the dashboard/API reports is_selectable: false.
    const permission =
      groups.find((group) => group.name === name && group.id && group.is_selectable !== false) ??
      groups.find((group) => group.name === name && group.id);
    if (!permission)
      throw new StackError(
        "MISSING_PERMISSION",
        `${name} is not available to this credential. Verify the account role and token scopes, or use a bootstrap token that can grant it.`,
        { exitCode: 4, guide: "setup" },
      );
    return { id: permission.id };
  });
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
}: SetupOptions) {
  const root = resolve(directory);
  const manifest = await loadProject(root);
  const saved = await readJson<SetupJournal>(join(root, ".cf-stack/setup.json"));
  account ??= saved?.account;
  repo ??= saved?.repo;
  requireValue(
    account && /^[a-f0-9]{32}$/.test(account),
    "setup requires a Cloudflare --account ID (32 lowercase hex characters)",
  );
  requireValue(
    repo && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(repo),
    "setup requires --repo owner/name",
  );
  const bucket = `${manifest.project.name}-tfstate-${manifest.project.id.slice(0, 8)}`;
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
  return {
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
}

export async function setupProject(options: SetupOptions, dependencies: SetupDependencies = {}) {
  const plan = await setupPlan(options);
  if (options.dryRun) return { ...plan, dryRun: true, remoteChanges: false };
  if (!options.yes)
    throw new StackError(
      "CONFIRMATION_REQUIRED",
      "Review setup --dry-run, then pass --yes to approve these remote operations. Initial commit/push also requires --deploy.",
      {
        exitCode: 6,
        details: { plan },
        guide: "agents",
      },
    );
  const exec = dependencies.run ?? run;
  const probe = dependencies.verifyR2 ?? verifyR2;
  const request = dependencies.fetch ?? fetch;
  const progress = dependencies.progress ?? (() => {});
  // OAuth cannot reliably mint Account API tokens; an explicit bootstrap token
  // is used only for cf subprocesses and is never persisted or reported.
  const bootstrapToken =
    dependencies.bootstrapToken ??
    (dependencies.run
      ? undefined
      : process.env.CF_STACK_BOOTSTRAP_TOKEN || process.env.CLOUDFLARE_API_TOKEN);
  const root = plan.directory;
  return withLock(root, "project", async () => {
    const manifest = await loadProject(root);
    const file = join(root, ".cf-stack/setup.json");
    const journal: SetupJournal = (await readJson<SetupJournal>(file)) ?? {
      schemaVersion: 1,
      projectId: plan.projectId,
      account: plan.account,
      repo: plan.repo,
      bucket: plan.bucket,
      visibility: plan.visibility,
      steps: {},
      tokens: {},
    };
    journal.auth = { method: bootstrapToken ? "bootstrap-token" : "oauth" };
    let repoHomepage: string | undefined;
    const save = () => atomicJson(file, journal);
    const step = async (name: string, operation: () => Promise<unknown>) => {
      progress(name);
      await operation();
      journal.steps[name] = { completedAt: new Date().toISOString() };
      await save();
    };
    const cfPath = join(root, "node_modules/.bin/cf");
    const cfEnv = {
      CLOUDFLARE_ACCOUNT_ID: plan.account,
      CI: "true",
      CF_SEND_TELEMETRY: "false",
      ...(bootstrapToken ? { CLOUDFLARE_API_TOKEN: bootstrapToken } : {}),
    };
    const credentialError = () =>
      bootstrapToken
        ? new StackError(
            "BOOTSTRAP_TOKEN_INSUFFICIENT",
            "CF_STACK_BOOTSTRAP_TOKEN was denied. Grant Account API Tokens: Edit plus every permission this project provisions, then retry.",
            { exitCode: 4, guide: "setup" },
          )
        : new StackError(
            "TOKEN_PROVISIONING_REQUIRED",
            "cf OAuth login cannot manage Account API tokens. Create an Account API token with Account API Tokens: Edit plus the permissions being provisioned, then set CF_STACK_BOOTSTRAP_TOKEN.",
            { exitCode: 4, guide: "setup" },
          );
    // cf owns its OAuth session; only this process receives the bootstrap token.
    const cf = async <T = unknown,>(args: string[]): Promise<T> => {
      const result = await exec(cfPath, args, { cwd: root, env: cfEnv, allowFailure: true });
      if (result.code !== 0) {
        if (/\b403\b|9109|Unauthorized|Forbidden/i.test(result.stderr)) throw credentialError();
        throw new StackError(
          "CLOUDFLARE_ACCESS_FAILED",
          "A cf command failed. Check network/API status and the recovery guide before retrying.",
          {
            exitCode: 5,
            retryable: true,
            details: { tool: "cf", exitCode: result.code },
            guide: "setup",
          },
        );
      }
      return parseResponse<T>(result.stdout);
    };
    const gh = async (args: string[], input?: string) => exec("gh", args, { cwd: root, input });
    const ghJson = async <T = unknown,>(args: string[], input?: string): Promise<T> =>
      parseResponse<T>((await gh(args, input)).stdout);
    const cloudGet = async (url: string, headers: Record<string, string>) => {
      for (let attempt = 0; ; attempt++) {
        const response = await request(url, { headers, signal: AbortSignal.timeout(15_000) });
        if (![401, 403, 429].includes(response.status) && response.status < 500) return response;
        if (attempt >= 4)
          throw new StackError(
            "CLOUDFLARE_ACCESS_FAILED",
            "Cloudflare access failed after bounded propagation/retry checks. Review credential permissions before retrying.",
            { exitCode: 4, retryable: true, guide: "setup" },
          );
        await response.body?.cancel();
        await (dependencies.delay ?? delay)(500 * 2 ** attempt);
      }
    };
    const listTokens = async () => {
      const tokens: RemoteToken[] = [];
      for (let page = 1; page <= 100; page++) {
        const response = await cf<{ result_info?: { total_pages?: number } }>([
          "accounts",
          "tokens",
          "list",
          "--page",
          String(page),
          "--per-page",
          "20",
          "--include-expired",
        ]);
        const items = resultArray<RemoteToken>(response);
        tokens.push(...items);
        if (
          (response.result_info?.total_pages && page >= response.result_info.total_pages) ||
          items.length < 20
        )
          return tokens;
      }
      throw new StackError(
        "PAGINATION_LIMIT",
        "Token listing exceeded the bounded page limit. No token ownership was guessed.",
        { exitCode: 5 },
      );
    };
    const listGitHub = async (endpoint: string, key: string) => {
      const items: GitHubItem[] = [];
      for (let page = 1; page <= 100; page++) {
        const response = await ghJson<Record<string, unknown>>([
          "api",
          `${endpoint}?per_page=100&page=${page}`,
        ]);
        if (!Array.isArray(response[key]))
          throw new StackError("INVALID_TOOL_RESPONSE", "Unexpected GitHub collection response", {
            exitCode: 5,
          });
        items.push(...(response[key] as GitHubItem[]));
        if (
          response[key].length < 100 ||
          (typeof response.total_count === "number" &&
            Number.isInteger(response.total_count) &&
            items.length >= response.total_count)
        )
          return items;
      }
      throw new StackError("PAGINATION_LIMIT", "GitHub listing exceeded the bounded page limit.", {
        exitCode: 5,
      });
    };
    const repoEndpoint = `repos/${plan.repo}`;
    const envEndpoint = `${repoEndpoint}/environments/production`;
    const fingerprint = createHash("sha256").update(JSON.stringify(plan.permissions)).digest("hex");

    await step("preflight", async () => {
      if (!dependencies.run && process.env.CLOUDFLARE_API_KEY) {
        throw new StackError(
          "AUTH_ENV_CONFLICT",
          "Global API keys are not supported. Unset CLOUDFLARE_API_KEY and use CF_STACK_BOOTSTRAP_TOKEN or cf OAuth login.",
          { exitCode: 4, guide: "setup" },
        );
      }
      if (!dependencies.run)
        await access(cfPath).catch(() => {
          throw new StackError(
            "DEPENDENCIES_MISSING",
            "Run npm install in the generated project before setup.",
            { exitCode: 4, guide: "getting-started" },
          );
        });
      const version = (await exec(cfPath, ["--version"], { cwd: root })).stdout.trim();
      if (version !== CF_VERSION)
        throw new StackError(
          "UNSUPPORTED_CF_VERSION",
          `Use cf ${CF_VERSION}; the bootstrap contract is version-pinned.`,
          { exitCode: 4 },
        );
      const terraform = parseResponse<{ terraform_version: string }>(
        (await exec("terraform", ["version", "-json"], { cwd: root })).stdout,
      );
      const [major, minor] = String(terraform.terraform_version).split(".").map(Number);
      requireValue(major === 1 && minor >= 10, "Terraform >=1.10 and <2 is required");
      const user = await ghJson<{ login?: string }>(["api", "user"]);
      requireValue(
        plan.repo.split("/")[0].toLowerCase() === user.login?.toLowerCase(),
        "V1 supports your authenticated personal GitHub account, not organization repositories.",
      );
      // Environment-secret availability is decided by the repository/plan at
      // write time. gh tokens without the `user` scope do not report `plan`,
      // so inferring support from it would reject working repositories.
      const groups = resultArray<PermissionGroup>(
        await cf(["accounts", "tokens", "permission-groups", "list"]),
      );
      resolvePermissions(groups, [...plan.permissions, "Workers R2 Storage Bucket Item Write"]);
      journal.permissionGroups = groups
        .filter((group) =>
          [...plan.permissions, "Workers R2 Storage Bucket Item Write"].includes(group.name),
        )
        .map(({ id, name, is_selectable }) => ({ id, name, is_selectable }));
      if (options.deploy) {
        if (!dependencies.run)
          await access(join(root, "package-lock.json")).catch(() => {
            throw new StackError(
              "LOCKFILE_MISSING",
              "Run npm install before first deployment; CI requires package-lock.json.",
              { exitCode: 4 },
            );
          });
        await exec("git", ["--version"], { cwd: root });
        await exec("terraform", ["-chdir=terraform", "init", "-backend=false", "-input=false"], {
          cwd: root,
        });
      }
    });

    await step("repository", async () => {
      const existing = await exec("gh", ["api", repoEndpoint], { cwd: root, allowFailure: true });
      const marker = `cf-stack-${manifest.project.id}`;
      // Historical projects used either separator for the same ownership value.
      const legacyMarker = `cf-stack:${manifest.project.id}`;
      const ownsDescription = (description: unknown) =>
        typeof description === "string" &&
        (description === marker ||
          description.startsWith(`${marker} `) ||
          description === legacyMarker ||
          description.startsWith(`${legacyMarker} `));
      const editRepo = async (args: string[], code: string, message: string, exitCode = 4) => {
        const result = await exec("gh", ["repo", "edit", plan.repo, ...args], {
          cwd: root,
          allowFailure: true,
        });
        if (result.code !== 0) throw new StackError(code, message, { exitCode, retryable: true });
      };
      if (existing.code === 0) {
        const repo = parseResponse<Repository>(existing.stdout);
        // An earlier release recorded ownership as a topic; accept it once so
        // the repository can migrate back to a description marker.
        const ownedByTopic = Array.isArray(repo.topics) && repo.topics.includes(marker);
        if (!ownsDescription(repo.description) && !ownedByTopic) {
          throw new StackError(
            "RESOURCE_EXISTS",
            "GitHub repository exists without this project's ownership marker. Nothing was adopted.",
            { exitCode: 3 },
          );
        }
        if (repo.private !== (plan.visibility === "private")) {
          throw new StackError(
            "RESOURCE_EXISTS",
            "GitHub repository exists with different visibility. Nothing was adopted.",
            { exitCode: 3 },
          );
        }
        if (repo.description !== marker) {
          await editRepo(
            ["--description", marker],
            "GITHUB_ACCESS_FAILED",
            "Cannot record this project's ownership marker in the repository description. Check gh admin access and retry.",
          );
        }
        if (ownedByTopic) {
          await exec("gh", ["repo", "edit", plan.repo, "--remove-topic", marker], {
            cwd: root,
            allowFailure: true,
          });
        }
        repoHomepage = repo.homepage ?? "";
      } else {
        if (!/\b404\b/.test(existing.stderr))
          throw new StackError(
            "GITHUB_ACCESS_FAILED",
            "Cannot inspect GitHub repository. Fix authentication/network access before retrying.",
            { exitCode: 4, retryable: true },
          );
        await gh(["repo", "create", plan.repo, `--${plan.visibility}`, "--description", marker]);
        repoHomepage = "";
      }
    });
    await withProductionLease(
      {
        repo: plan.repo,
        project: manifest.project,
        journal,
        save,
        gh: (args, input) =>
          exec("gh", args, { cwd: root, input, timeout: 15_000, allowFailure: true }),
        pause: dependencies.delay,
        clock: dependencies.leaseClock,
        wallClock: dependencies.now,
      },
      async (assertLease) => {
        await step("productionLease", async () => {});
        await step("environment", async () => {
          const existing = await exec("gh", ["api", envEndpoint], {
            cwd: root,
            allowFailure: true,
          });
          if (existing.code === 0) {
            const policy = parseResponse<{
              deployment_branch_policy?: {
                custom_branch_policies?: boolean;
                protected_branches?: boolean;
              };
            }>(existing.stdout).deployment_branch_policy;
            if (!policy?.custom_branch_policies || policy.protected_branches) {
              throw new StackError(
                "ENVIRONMENT_POLICY_CONFLICT",
                "Existing production branch policy differs. Review it manually; existing protection rules are not overwritten.",
                { exitCode: 3 },
              );
            }
          } else {
            if (!/\b404\b/.test(existing.stderr))
              throw new StackError(
                "ENVIRONMENT_UNAVAILABLE",
                "Cannot inspect the production environment. Check repository access and whether environment secrets are available for this repository.",
                { exitCode: 4, guide: "setup" },
              );
            await assertLease();
            await ghJson(
              ["api", "--method", "PUT", envEndpoint, "--input", "-"],
              JSON.stringify({
                deployment_branch_policy: {
                  protected_branches: false,
                  custom_branch_policies: true,
                },
              }),
            );
          }
          const policies = await listGitHub(
            `${envEndpoint}/deployment-branch-policies`,
            "branch_policies",
          );
          if (policies.some((policy) => policy.name !== "main" || policy.type !== "branch")) {
            throw new StackError(
              "ENVIRONMENT_POLICY_CONFLICT",
              "Production has unexpected branch/tag policies. Review them; cf-stack will not silently weaken or remove rules.",
              { exitCode: 3 },
            );
          }
          if (!policies.length) {
            await assertLease();
            await ghJson(
              [
                "api",
                "--method",
                "POST",
                `${envEndpoint}/deployment-branch-policies`,
                "--input",
                "-",
              ],
              JSON.stringify({ name: "main", type: "branch" }),
            );
          }
          const secrets = await listGitHub(`${envEndpoint}/secrets`, "secrets");
          const reserved: Record<string, string> = {
            CLOUDFLARE_API_TOKEN: "deploy",
            R2_ACCESS_KEY_ID: "state",
            R2_SECRET_ACCESS_KEY: "state",
          };
          if (
            secrets.some(
              (secret) => reserved[secret.name] && !journal.tokens[reserved[secret.name]],
            )
          ) {
            throw new StackError(
              "SECRET_CONFLICT",
              "Production already contains deployment credentials not recorded in this journal. Nothing was overwritten.",
              { exitCode: 3 },
            );
          }
          const names = new Set(secrets.map((secret) => secret.name));
          if (plan.envSealed && !names.has("AGE_KEY")) {
            if (options.deploy) {
              throw new StackError(
                "AGE_KEY_MISSING",
                "This project has .env.age but the production AGE_KEY secret is missing. Run cf-stack env ci-key --yes before deploying.",
                { exitCode: 4, guide: "environment" },
              );
            }
            progress(
              "warning: .env.age is present but production AGE_KEY is not set; run cf-stack env ci-key --yes before deployment.",
            );
          }
          const remoteTokens = Object.keys(journal.tokens).length ? await listTokens() : [];
          for (const [kind, token] of Object.entries(journal.tokens)) {
            const required =
              kind === "state"
                ? ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]
                : ["CLOUDFLARE_API_TOKEN"];
            const remote = remoteTokens.find((item) => item.id === token.id);
            if (
              token.status === "delivered" &&
              (required.some((name) => !names.has(name)) ||
                !remote ||
                (remote.status && remote.status !== "active"))
            ) {
              token.status = "pending";
              await save();
            }
          }
        });
        await step("stateBucket", async () => {
          // List/get errors are never interpreted as "missing" without an explicit 404.
          const found = await exec(cfPath, ["r2", "buckets", "get", plan.bucket], {
            cwd: root,
            env: cfEnv,
            allowFailure: true,
          });
          if (found.code === 0) {
            if (!journal.bucketIntent)
              throw new StackError(
                "RESOURCE_EXISTS",
                "State bucket already exists without an ownership record. Nothing was adopted.",
                { exitCode: 3 },
              );
            const bucket = parseResponse<{ storage_class?: string }>(found.stdout);
            if (bucket.storage_class && bucket.storage_class !== "Standard")
              throw new StackError(
                "BUCKET_CONFIGURATION_CHANGED",
                "State bucket is not Standard storage.",
                { exitCode: 6 },
              );
          } else {
            if (!/\b404\b|10006|NoSuchBucket/.test(found.stderr))
              throw new StackError(
                "R2_UNAVAILABLE",
                "Cannot inspect the state bucket. Enable R2 manually, check bootstrap token R2 permissions, and retry.",
                { exitCode: 4, retryable: true, guide: "state" },
              );
            if (journal.steps.stateBucket)
              throw new StackError(
                "STATE_BUCKET_MISSING",
                "Previously initialized state bucket is missing. Restore state; do not silently recreate it.",
                { exitCode: 6, guide: "state" },
              );
            journal.bucketIntent = { name: plan.bucket, createdAt: new Date().toISOString() };
            await save(); // A lost create response can be recovered on the next run.
            await assertLease();
            await cf([
              "r2",
              "buckets",
              "create",
              "--name",
              plan.bucket,
              "--storage-class",
              "Standard",
            ]);
          }
        });

        const upload = async (name: string, value: string) => {
          await assertLease();
          const result = await exec(
            "gh",
            ["secret", "set", name, "--repo", plan.repo, "--env", "production"],
            { cwd: root, input: value, allowFailure: true },
          );
          if (result.code !== 0) {
            if (/\b403\b|\b404\b|forbidden|not found/i.test(result.stderr)) {
              throw new StackError(
                "ENVIRONMENT_UNAVAILABLE",
                "GitHub rejected a production environment secret. This repository may not support environment secrets on its plan/visibility, or gh lacks admin access. No fallback to repository secrets; nothing was overwritten.",
                { exitCode: 4, guide: "setup" },
              );
            }
            throw new StackError(
              "GITHUB_SECRET_UPLOAD_FAILED",
              "GitHub could not store a production environment secret. Check gh authentication and retry; the value was not logged.",
              { exitCode: 5, retryable: true, details: { tool: "gh", exitCode: result.code } },
            );
          }
          return result.stdout;
        };
        const revoke = async (id: string | undefined) => {
          requireValue(id, "Cannot revoke a token without a recorded ID");
          const tokens = await listTokens();
          if (tokens.some((token) => token.id === id)) {
            await assertLease();
            await cf(["accounts", "tokens", "delete", id, "--force"]);
          }
        };
        async function ensureToken(
          kind: string,
          permissions: string[],
          resources: Record<string, string>,
          use: (created: CreatedToken) => Promise<void>,
        ) {
          let token = journal.tokens[kind];
          const current = kind === "deploy" ? fingerprint : "state-v1";
          if (token?.status === "delivered" && token.fingerprint === current) return;
          const previous = token?.status === "delivered" ? token : token?.previous;
          if (previous) requireValue(previous.id, "A delivered token is missing its recorded ID");
          if (token?.status === "pending") {
            const tokens = await listTokens();
            for (const orphan of tokens.filter((item) => item.name === token.name))
              await revoke(orphan.id);
            // Keep an old delivered token alive until its replacement is uploaded.
          }
          token = {
            name: `cf-stack:${manifest.project.id}:${kind}:${randomUUID()}`,
            status: "pending",
            fingerprint: current,
            ...(previous ? { previous: { id: previous.id! } } : {}),
          };
          journal.tokens[kind] = token;
          await save();
          await assertLease();
          const created = await cf<CreatedToken>([
            "accounts",
            "tokens",
            "create",
            "--body",
            JSON.stringify({
              name: token.name,
              policies: [
                {
                  effect: "allow",
                  resources,
                  permission_groups: resolvePermissions(
                    journal.permissionGroups ?? [],
                    permissions,
                  ),
                },
              ],
            }),
          ]);
          if (!created.id || !created.value)
            throw new StackError(
              "TOKEN_RESPONSE_INCOMPLETE",
              "Token creation response was incomplete. Retry setup to revoke/recreate the pending token.",
              { exitCode: 5, retryable: true },
            );
          token.id = created.id;
          await save();
          await use(created);
          token.status = "delivered";
          if (previous) await revoke(previous.id);
          delete token.previous;
          await save();
        }
        await step("stateCredentials", () =>
          ensureToken(
            "state",
            ["Workers R2 Storage Bucket Item Write"],
            { [`com.cloudflare.edge.r2.bucket.${plan.account}_default_${plan.bucket}`]: "*" },
            async (created) => {
              const secretAccessKey = createHash("sha256").update(created.value).digest("hex");
              await assertLease(); // The probe writes a disposable lock object.
              await probe({
                account: plan.account,
                bucket: plan.bucket,
                accessKeyId: created.id,
                secretAccessKey,
              });
              await upload("R2_ACCESS_KEY_ID", created.id);
              await upload("R2_SECRET_ACCESS_KEY", secretAccessKey);
            },
          ),
        );
        await step("deploymentCredentials", () =>
          ensureToken(
            "deploy",
            plan.permissions,
            { [`com.cloudflare.api.account.${plan.account}`]: "*" },
            async (created) => {
              const headers = { authorization: `Bearer ${created.value}` };
              const prefix = `https://api.cloudflare.com/client/v4/accounts/${plan.account}/workers`;
              const subdomainResponse = await cloudGet(`${prefix}/subdomain`, headers);
              const subdomain = (
                (await subdomainResponse.json()) as { result?: { subdomain?: string } }
              ).result?.subdomain;
              if (!subdomainResponse.ok || !/^[a-z0-9-]+$/.test(subdomain ?? "")) {
                throw new StackError(
                  "WORKERS_SUBDOMAIN_REQUIRED",
                  "Initialize this account's workers.dev subdomain in the Dashboard, then rerun setup. Existing subdomains will not be changed.",
                  { exitCode: 4, guide: "setup" },
                );
              }
              const worker = await cloudGet(
                `${prefix}/scripts/${manifest.project.name}/settings`,
                headers,
              );
              if (worker.ok) {
                const settings = (
                  (await worker.json()) as {
                    result?: { bindings?: { name: string; text?: string }[] };
                  }
                ).result;
                const owned =
                  journal.steps.deploymentCredentials &&
                  settings?.bindings?.some(
                    (binding) =>
                      binding.name === "CF_STACK_PROJECT_ID" &&
                      binding.text === manifest.project.id,
                  );
                if (!owned)
                  throw new StackError(
                    "RESOURCE_EXISTS",
                    "A Worker with this name exists without this setup's recorded ownership and project binding. V1 does not adopt existing Workers.",
                    { exitCode: 3 },
                  );
              } else if (worker.status !== 404) {
                throw new StackError(
                  "WORKER_PREFLIGHT_FAILED",
                  "Cannot verify that the Worker name is unused. Check permissions and retry.",
                  { exitCode: 4, retryable: true },
                );
              }
              journal.url = `https://${manifest.project.name}.${subdomain}.workers.dev`;
              await upload("CLOUDFLARE_API_TOKEN", created.value);
            },
          ),
        );
        await step("variables", async () => {
          for (const [name, value] of Object.entries({
            CLOUDFLARE_ACCOUNT_ID: plan.account,
            TF_STATE_BUCKET: plan.bucket,
          })) {
            await assertLease();
            await gh([
              "variable",
              "set",
              name,
              "--repo",
              plan.repo,
              "--env",
              "production",
              "--body",
              value,
            ]);
          }
        });
      },
    ); // Release and verify the guard before pushing/waiting for a Deploy run.
    if (options.deploy) {
      await step("deployment", async () => {
        const git = (args: string[], extra: RunOptions = {}) =>
          exec("git", args, { cwd: root, ...extra });
        const directory = await git(["rev-parse", "--show-toplevel"], { allowFailure: true });
        if (directory.code === 0 && resolve(directory.stdout.trim()) !== root)
          throw new StackError(
            "GIT_ROOT_CONFLICT",
            "Project is inside a different Git repository. Refusing to stage or push parent files.",
            { exitCode: 3 },
          );
        if (directory.code !== 0) await git(["init", "-b", "main"]);
        const head = await git(["rev-parse", "--verify", "HEAD"], { allowFailure: true });
        if (head.code !== 0) {
          await git(["add", "--", "."]);
          await git(["commit", "-m", "Initialize Cloudflare Worker with cf-stack"]);
        } else {
          const status = await git(["status", "--porcelain"]);
          if (status.stdout.trim())
            throw new StackError(
              "DIRTY_WORKTREE",
              "Commit or review local changes before setup --deploy. cf-stack will not auto-commit an existing repository.",
              { exitCode: 3 },
            );
        }
        const branch = (await git(["branch", "--show-current"])).stdout.trim();
        requireValue(branch === "main", "Initial deployment must use main");
        const remote = await git(["remote", "get-url", "origin"], { allowFailure: true });
        const allowedRemotes = [
          `https://github.com/${plan.repo}.git`,
          `https://github.com/${plan.repo}`,
          `git@github.com:${plan.repo}.git`,
        ];
        if (remote.code === 0 && !allowedRemotes.includes(remote.stdout.trim()))
          throw new StackError(
            "GIT_REMOTE_CONFLICT",
            "Origin points to another repository. Nothing was pushed.",
            { exitCode: 3 },
          );
        if (remote.code !== 0)
          await git(["remote", "add", "origin", `https://github.com/${plan.repo}.git`]);
        const sha = (await git(["rev-parse", "HEAD"])).stdout.trim();
        journal.deployment = { sha, requestedAt: new Date().toISOString() };
        await save();
        await git(["push", "-u", "origin", "main"], { timeout: 120_000 });
        let workflow;
        let listError;
        for (let attempt = 0; attempt < 40; attempt++) {
          // GitHub can briefly 404 a workflow that was pushed moments ago.
          const listed = await exec(
            "gh",
            [
              "run",
              "list",
              "--repo",
              plan.repo,
              "--workflow",
              "deploy.yml",
              "--commit",
              sha,
              "--json",
              "databaseId,status,conclusion,url,headSha",
            ],
            { cwd: root, allowFailure: true },
          );
          if (listed.code === 0) {
            const runs = parseResponse<DeployRun[]>(listed.stdout);
            if (!Array.isArray(runs))
              throw new StackError(
                "INVALID_TOOL_RESPONSE",
                "Unexpected GitHub workflow-run listing response.",
                { exitCode: 5 },
              );
            workflow = runs.find((item) => item.headSha === sha);
            if (workflow) break;
          } else {
            listError = listed;
            const transient = /\b404\b|not found|could not resolve|workflow/i.test(listed.stderr);
            if (!transient && attempt >= 4) {
              throw new StackError(
                "GITHUB_ACCESS_FAILED",
                "Cannot list Deploy workflow runs. Check GitHub authentication and Actions access, then rerun setup.",
                { exitCode: 4, retryable: true, details: { tool: "gh", exitCode: listed.code } },
              );
            }
          }
          await (dependencies.delay ?? delay)(3_000);
        }
        if (!workflow)
          throw new StackError(
            "WORKFLOW_NOT_FOUND",
            "Push completed but the Deploy run was not found. Check Actions permissions; rerun setup to resume.",
            {
              exitCode: 5,
              retryable: true,
              ...(listError ? { details: { tool: "gh", exitCode: listError.code } } : {}),
            },
          );
        journal.deployment.runId = workflow.databaseId;
        journal.deployment.runUrl = workflow.url;
        await save();
        if (workflow.status === "completed" && workflow.conclusion !== "success") {
          await gh(["run", "rerun", String(workflow.databaseId), "--repo", plan.repo, "--failed"]);
        }
        const watched = await exec(
          "gh",
          ["run", "watch", String(workflow.databaseId), "--repo", plan.repo, "--exit-status"],
          { cwd: root, timeout: 1_200_000, allowFailure: true },
        );
        if (watched.code !== 0) {
          throw new StackError(
            "DEPLOYMENT_FAILED",
            "The Deploy workflow did not succeed. Inspect its logs; resources were retained and setup is resumable.",
            {
              exitCode: 5,
              retryable: true,
              details: {
                workflowUrl: workflow.url,
                runId: workflow.databaseId,
                tool: "gh",
                exitCode: watched.code,
              },
            },
          );
        }
        const health = await request(`${journal.url}/health`, {
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        });
        const body = (await health.json()) as {
          ok?: unknown;
          projectId?: unknown;
          revision?: unknown;
        };
        if (
          !health.ok ||
          body.ok !== true ||
          body.projectId !== manifest.project.id ||
          body.revision !== sha
        ) {
          throw new StackError(
            "SMOKE_TEST_FAILED",
            "Workflow finished, but the expected project/revision is not healthy. Inspect the existing deployment; do not recreate data.",
            { exitCode: 5, retryable: true },
          );
        }
        // Publish the verified deployment URL in the repository website field.
        if (repoHomepage !== journal.url) {
          const edited = await exec("gh", ["repo", "edit", plan.repo, "--homepage", journal.url!], {
            cwd: root,
            allowFailure: true,
          });
          if (edited.code !== 0) {
            throw new StackError(
              "HOMEPAGE_UPDATE_FAILED",
              "Deployment verification succeeded, but GitHub did not accept the repository website update. The Worker and resources were retained; rerun setup to retry the metadata update.",
              {
                exitCode: 5,
                retryable: true,
                details: {
                  url: journal.url,
                  workflowUrl: workflow.url,
                  runId: workflow.databaseId,
                  tool: "gh",
                  exitCode: edited.code,
                },
              },
            );
          }
          repoHomepage = journal.url;
        }
      });
    }
    return {
      directory: root,
      repo: plan.repo,
      account: plan.account,
      stateBucket: plan.bucket,
      completedSteps: Object.keys(journal.steps),
      deployed: Boolean(options.deploy),
      productionLease: journal.productionLease,
      ...(journal.deployment ? { deployment: journal.deployment } : {}),
      ...(journal.url ? { url: journal.url } : {}),
      remoteChanges: true,
    };
  }).catch(async (error) => {
    const journal = await readJson<SetupJournal>(join(root, ".cf-stack/setup.json")).catch(
      () => undefined,
    );
    if (!(error instanceof StackError))
      error = new StackError(
        "SETUP_FAILED",
        "Setup stopped. Existing resources were retained; fix the cause and rerun setup. Sensitive tool output was withheld.",
        { exitCode: 5, retryable: true },
      );
    error.details = {
      ...error.details,
      completedSteps: Object.keys(journal?.steps ?? {}),
      nextAction: `cf-stack setup --directory ${JSON.stringify(root)} --dry-run --json`,
      ...(journal?.deployment?.runUrl ? { workflowUrl: journal.deployment.runUrl } : {}),
      ...(journal?.productionLease?.runUrl ? { guardRunUrl: journal.productionLease.runUrl } : {}),
    };
    throw error;
  });
}
