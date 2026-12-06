/**
 * Initial commit and deployment verification. This phase runs after the
 * production lease is released and owns only git, workflow and health checks.
 */
import { resolve } from "node:path";
import { parseResponse } from "./process.mjs";
import { StackError, requireValue } from "./errors.mjs";
import type { Manifest } from "./manifest.mjs";
import type { RunResult, RunOptions } from "./process.mjs";
import type { SetupJournal } from "./contracts.mjs";
import type { SetupPlan } from "./setup.mjs";

interface DeployRun {
  databaseId: number;
  status: string;
  conclusion?: string;
  url: string;
  headSha: string;
}

export interface DeploymentContext {
  exec: typeof import("./process.mjs").run;
  gh: (args: string[], input?: string) => Promise<RunResult>;
  request: typeof fetch;
  pause: (milliseconds: number) => Promise<unknown>;
  root: string;
  plan: SetupPlan;
  manifest: Manifest;
  journal: SetupJournal;
  save: () => Promise<void>;
  step: (name: string, operation: () => Promise<unknown>) => Promise<void>;
  repoHomepage?: string;
}

export async function deployProject({
  exec,
  gh,
  request,
  pause,
  root,
  plan,
  manifest,
  journal,
  save,
  step,
  repoHomepage,
}: DeploymentContext): Promise<string | undefined> {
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
      await pause(3_000);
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
  return repoHomepage;
}
