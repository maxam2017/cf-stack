/**
 * Remote setup execution. The public setup module owns planning and approval;
 * this module owns the resumable journal, transports, lease and deployment.
 */
import { createHash, randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { loadProject } from "./project.mjs";
import { atomicJson, readJson, withLock } from "./files.mjs";
import { run, parseResponse, resultArray } from "./process.mjs";
import { verifyR2 } from "./r2.mjs";
import { StackError, requireValue } from "./errors.mjs";
import { withProductionLease } from "./production-lease.mjs";
import type { PermissionGroup, SetupJournal } from "./contracts.mjs";
import type { SetupDependencies, SetupOptions, SetupPlan } from "./setup.mjs";
import { deployProject } from "./setup-deployment.mjs";
import { CF_VERSION, resolvePermissions } from "./setup-shared.mjs";

type RemoteToken = {
  id: string;
  name: string;
  status?: string;
};
type CreatedToken = {
  id: string;
  value: string;
};
type GitHubItem = {
  name: string;
  type?: string;
};
type Repository = {
  topics?: string[];
  description?: string;
  private: boolean;
  homepage?: string;
};

export async function runSetupRuntime(
  plan: SetupPlan,
  options: SetupOptions,
  dependencies: SetupDependencies,
) {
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
  const staging = plan.staging;
  const environment = staging ? "staging" : "production";
  const secretNames = staging
    ? {
        deploy: "STAGING_CLOUDFLARE_API_TOKEN",
        access: "STAGING_R2_ACCESS_KEY_ID",
        key: "STAGING_R2_SECRET_ACCESS_KEY",
      }
    : {
        deploy: "CLOUDFLARE_API_TOKEN",
        access: "R2_ACCESS_KEY_ID",
        key: "R2_SECRET_ACCESS_KEY",
      };
  const file = join(root, staging ? ".cf-stack/staging-setup.json" : ".cf-stack/setup.json");
  return withLock(root, "project", async () => {
    const manifest = await loadProject(root);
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
    if (
      journal.projectId !== plan.projectId ||
      journal.account !== plan.account ||
      journal.repo !== plan.repo ||
      journal.bucket !== plan.bucket ||
      journal.visibility !== plan.visibility
    )
      throw new StackError(
        "SETUP_TARGET_CHANGED",
        "Setup target changed while acquiring the lock.",
        {
          exitCode: 3,
        },
      );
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
    const envEndpoint = `${repoEndpoint}/environments/${environment}`;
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
        if (!staging && repo.description !== marker) {
          await editRepo(
            ["--description", marker],
            "GITHUB_ACCESS_FAILED",
            "Cannot record this project's ownership marker in the repository description. Check gh admin access and retry.",
          );
        }
        if (!staging && ownedByTopic) {
          await exec("gh", ["repo", "edit", plan.repo, "--remove-topic", marker], {
            cwd: root,
            allowFailure: true,
          });
        }
        repoHomepage = repo.homepage ?? "";
      } else {
        if (staging)
          throw new StackError(
            "GITHUB_ACCESS_FAILED",
            "Staging requires the existing owned repository.",
            {
              exitCode: 4,
            },
          );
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
    const configure = async (assertLease: () => Promise<void>) => {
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
              `Existing ${environment} branch policy differs. Existing protection rules are not overwritten.`,
              { exitCode: 3 },
            );
          }
        } else {
          if (!/\b404\b/.test(existing.stderr))
            throw new StackError(
              "ENVIRONMENT_UNAVAILABLE",
              `Cannot inspect the ${environment} environment. Check repository access and environment secret support.`,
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
            `The ${environment} environment has unexpected branch/tag policies. Review them before retrying.`,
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
          [secretNames.deploy]: "deploy",
          [secretNames.access]: "state",
          [secretNames.key]: "state",
        };
        if (
          secrets.some((secret) => reserved[secret.name] && !journal.tokens[reserved[secret.name]])
        ) {
          throw new StackError(
            "SECRET_CONFLICT",
            `The ${environment} environment already contains deployment credentials not recorded in this journal. Nothing was overwritten.`,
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
            kind === "state" ? [secretNames.access, secretNames.key] : [secretNames.deploy];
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
          ["secret", "set", name, "--repo", plan.repo, "--env", environment],
          { cwd: root, input: value, allowFailure: true },
        );
        if (result.code !== 0) {
          if (/\b403\b|\b404\b|forbidden|not found/i.test(result.stderr)) {
            throw new StackError(
              "ENVIRONMENT_UNAVAILABLE",
              `GitHub rejected a ${environment} environment secret. Check plan support and gh admin access. No fallback to repository secrets; nothing was overwritten.`,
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
                permission_groups: resolvePermissions(journal.permissionGroups ?? [], permissions),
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
            await upload(secretNames.access, created.id);
            await upload(secretNames.key, secretAccessKey);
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
            const workerName = staging?.worker ?? manifest.project.name;
            const worker = await cloudGet(`${prefix}/scripts/${workerName}/settings`, headers);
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
                    binding.name === "CF_STACK_PROJECT_ID" && binding.text === manifest.project.id,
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
            journal.url = `https://${workerName}.${subdomain}.workers.dev`;
            await upload(secretNames.deploy, created.value);
          },
        ),
      );
      await step("variables", async () => {
        const variables = staging
          ? {
              STAGING_CLOUDFLARE_ACCOUNT_ID: plan.account,
              STAGING_TF_STATE_BUCKET: plan.bucket,
              CLOUDFLARE_PRODUCTION_ACCOUNT_ID: staging.productionAccount,
              CF_STACK_STAGING_WORKER: staging.worker,
              CF_STACK_STAGING_SHARED_ACCOUNT: String(staging.sharedAccount),
            }
          : { CLOUDFLARE_ACCOUNT_ID: plan.account, TF_STATE_BUCKET: plan.bucket };
        for (const [name, value] of Object.entries(variables)) {
          await assertLease();
          await gh([
            "variable",
            "set",
            name,
            "--repo",
            plan.repo,
            "--env",
            environment,
            "--body",
            value,
          ]);
        }
      });
    };
    if (staging) {
      await gh(["api", `${repoEndpoint}/contents/.github/workflows/staging.yml?ref=main`]);
      const getGate = async (name: string) => {
        const result = await exec("gh", ["api", `${repoEndpoint}/actions/variables/${name}`], {
          cwd: root,
          allowFailure: true,
        });
        if (result.code === 0) return parseResponse<{ value: string }>(result.stdout).value;
        if (/\b404\b/.test(result.stderr)) return undefined;
        throw new StackError(
          "GITHUB_ACCESS_FAILED",
          "Cannot inspect a staging activation setting.",
          {
            exitCode: 4,
          },
        );
      };
      const gate = await getGate("CF_STACK_STAGING_ENABLED");
      if (gate === "true") {
        if (
          !journal.steps.variables ||
          journal.tokens.deploy?.fingerprint !== fingerprint ||
          journal.tokens.deploy.status !== "delivered" ||
          journal.tokens.state?.status !== "delivered"
        )
          throw new StackError(
            "STAGING_ENABLED",
            "Staging is already enabled. Setup cannot take over or change its credentials while enabled.",
            { exitCode: 6, guide: "staging" },
          );
      } else {
        const previewGate = await getGate("CF_STACK_PR_PREVIEW_ENABLED");
        const cleanupGate = await getGate("CF_STACK_PR_PREVIEW_CLEANUP");
        if (previewGate === "true" || cleanupGate === "true")
          throw new StackError(
            "STAGING_ACTIVE",
            "Disable PR Preview publishing and cleanup, then drain their runs before changing staging credentials.",
            {
              exitCode: 6,
              guide: "staging",
            },
          );
        // Existing runs can have read the gate before an operator turned it off.
        if (
          gate !== undefined ||
          previewGate !== undefined ||
          cleanupGate !== undefined ||
          journal.steps.variables
        ) {
          const recent = await listGitHub(`${repoEndpoint}/actions/runs`, "workflow_runs");
          if (
            recent.some(
              (item) =>
                (!("path" in item) ||
                  item.path === ".github/workflows/staging.yml" ||
                  item.path === ".github/workflows/preview.yml") &&
                (!("status" in item) || item.status !== "completed"),
            )
          )
            throw new StackError(
              "STAGING_ACTIVE",
              "Wait for staging and Preview workflow runs to finish before setup.",
              {
                exitCode: 6,
                retryable: true,
                guide: "staging",
              },
            );
        }
        await configure(async () => {});
        await step("enabled", () =>
          gh([
            "variable",
            "set",
            "CF_STACK_STAGING_ENABLED",
            "--repo",
            plan.repo,
            "--body",
            "true",
          ]),
        );
      }
    } else {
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
          await configure(assertLease);
        },
      );
    }
    if (options.deploy)
      await deployProject({
        exec,
        gh,
        request,
        pause: dependencies.delay ?? delay,
        root,
        plan,
        manifest,
        journal,
        save,
        step,
        repoHomepage,
      });
    return {
      directory: root,
      repo: plan.repo,
      account: plan.account,
      stateBucket: plan.bucket,
      completedSteps: Object.keys(journal.steps),
      ...(staging ? { environment: "staging", worker: staging.worker } : {}),
      deployed: Boolean(options.deploy),
      productionLease: journal.productionLease,
      ...(journal.deployment ? { deployment: journal.deployment } : {}),
      ...(journal.url ? { url: journal.url } : {}),
      remoteChanges: true,
    };
  }).catch(async (error) => {
    const journal = await readJson<SetupJournal>(file).catch(() => undefined);
    if (!(error instanceof StackError))
      error = new StackError(
        "SETUP_FAILED",
        "Setup stopped. Existing resources were retained; fix the cause and rerun setup. Sensitive tool output was withheld.",
        { exitCode: 5, retryable: true },
      );
    error.details = {
      ...error.details,
      completedSteps: Object.keys(journal?.steps ?? {}),
      nextAction: `cf-stack setup${staging ? " --staging" : ""} --directory ${JSON.stringify(root)} --dry-run --json`,
      ...(journal?.deployment?.runUrl ? { workflowUrl: journal.deployment.runUrl } : {}),
      ...(journal?.productionLease?.runUrl ? { guardRunUrl: journal.productionLease.runUrl } : {}),
    };
    throw error;
  });
}
