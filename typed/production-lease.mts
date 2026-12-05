/**
 * Coordinate setup with Deploy through the shared queued GitHub Actions guard.
 * A local lock alone cannot protect production from a concurrent remote run.
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { hostname } from "node:os";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { parseDocument } from "yaml";
import { StackError } from "./errors.mjs";
import { parseResponse } from "./process.mjs";
import type { GuardFiles, GuardJob, GuardRun, LeaseConfig, LeaseRecord } from "./contracts.mjs";

const WORKFLOW = "setup-guard.yml";
const WORKFLOW_PATH = `.github/workflows/${WORKFLOW}`;
const HOLD_MS = 25 * 60_000;
const LOCAL_WINDOW_MS = 15 * 60_000;
const MUTATION_BUDGET_MS = 3 * 60_000; // Each protected subprocess is bounded to 120s.
const ACTIVE_STATUSES = ["in_progress", "queued", "waiting", "pending", "requested"];
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const title = (id?: string) => `cf-stack setup ${id}`;
const normalize = (text: string) => text.replaceAll("\r\n", "\n").trimEnd();

function fail(code: string, message: string, details?: Record<string, unknown>, retryable = true) {
  return new StackError(code, message, {
    exitCode: 7,
    retryable,
    details,
    guide: "production-guard",
  });
}
function required(message: string) {
  return fail("PRODUCTION_GUARD_REQUIRED", message, undefined, false);
}
interface Workflow {
  concurrency?: { group?: string; queue?: string; "cancel-in-progress"?: boolean };
  jobs?: { deploy?: { environment?: string | { name?: string } } };
}
function yaml(text: string): Workflow | undefined {
  if (typeof text !== "string" || text.length > 100_000)
    throw required("Invalid or oversized production workflow. Follow the guard upgrade guide.");
  try {
    const doc = parseDocument(text, { uniqueKeys: true });
    if (doc.errors.length) throw new Error();
    return doc.toJS({ maxAliasCount: 50 }) as Workflow | undefined;
  } catch {
    throw required("Cannot safely parse production workflows. No credentials were changed.");
  }
}
export function validateProductionContracts(
  { deploy, guard, script, manifest }: GuardFiles,
  expected: Pick<GuardFiles, "guard" | "script">,
  project: LeaseConfig["project"],
) {
  const deployment = yaml(deploy);
  const lease = yaml(guard);
  for (const workflow of [deployment, lease]) {
    if (
      workflow?.concurrency?.group !== "production" ||
      workflow.concurrency.queue !== "max" ||
      workflow.concurrency["cancel-in-progress"] !== false
    ) {
      throw required(
        "Deploy and Setup guard must both use workflow-level production concurrency, queue: max, and cancel-in-progress: false.",
      );
    }
  }
  const environment = deployment?.jobs?.deploy?.environment;
  if ((typeof environment === "string" ? environment : environment?.name) !== "production") {
    throw required("Deploy must read credentials from the production environment.");
  }
  // Guard files form a versioned protocol, not an extensible deployment hook.
  // Exact parsed equality also rejects extra permissions, secret env entries,
  // alternate checkout repositories, shells and jobs.
  if (!isDeepStrictEqual(lease, yaml(expected.guard))) {
    throw required(
      "Setup guard differs from the supported lease protocol. Install the matching template workflow and script before retrying.",
    );
  }
  if (typeof script !== "string" || normalize(script) !== normalize(expected.script)) {
    throw required(
      "The committed setup-guard.mjs does not match this CLI's lease protocol. Follow the upgrade guide.",
    );
  }
  let remote: { project?: { id?: unknown; name?: unknown } };
  try {
    remote = JSON.parse(manifest) as typeof remote;
  } catch {
    throw required("Cannot verify the committed project identity.");
  }
  if (remote.project?.id !== project.id || remote.project?.name !== project.name) {
    throw required("Main belongs to a different project identity. No credentials were changed.");
  }
}

export class ProductionLease {
  repo: LeaseConfig["repo"];
  project: LeaseConfig["project"];
  journal: LeaseConfig["journal"];
  save: LeaseConfig["save"];
  gh: LeaseConfig["gh"];
  pause: NonNullable<LeaseConfig["pause"]>;
  clock: () => number;
  wallClock: () => number;
  base: string;
  record?: LeaseRecord;
  owned = false;
  deadline = 0;
  constructor({
    repo,
    project,
    journal,
    save,
    gh,
    pause = delay,
    clock = () => performance.now(),
    wallClock = Date.now,
  }: LeaseConfig) {
    this.repo = repo;
    this.project = project;
    this.journal = journal;
    this.save = save;
    this.gh = gh;
    this.pause = pause;
    this.clock = clock;
    this.wallClock = wallClock;
    this.base = `repos/${repo}`;
  }
  async call(args: string[], input?: string) {
    const result = await this.gh(args, input);
    if (result.code !== 0)
      throw fail(
        "PRODUCTION_GUARD_UNAVAILABLE",
        "Cannot coordinate production setup through GitHub. Check Actions permissions/network access; no unguarded fallback is allowed.",
      );
    return result;
  }
  async json<T>(endpoint: string): Promise<T> {
    return parseResponse<T>((await this.call(["api", endpoint])).stdout);
  }
  async main() {
    const result = await this.gh(["api", `${this.base}/git/ref/heads/main`]);
    if (result.code === 0) {
      const sha = parseResponse<{ object?: { sha?: string } }>(result.stdout).object?.sha;
      if (!sha || !/^[a-f0-9]{40}$/.test(sha))
        throw fail("PRODUCTION_GUARD_UNAVAILABLE", "Invalid main reference returned by GitHub.");
      return sha;
    }
    if (
      /\b404\b/.test(result.stderr) ||
      (/\b409\b/.test(result.stderr) && /repository is empty/i.test(result.stderr))
    )
      return undefined;
    throw fail(
      "PRODUCTION_GUARD_UNAVAILABLE",
      "Cannot determine the production branch. Fix GitHub access before retrying.",
    );
  }
  async content(path: string, sha: string) {
    const result = await this.gh(["api", `${this.base}/contents/${path}?ref=${sha}`]);
    if (result.code !== 0) {
      if (/\b404\b/.test(result.stderr))
        throw required(
          `Main is missing ${path}. Add the production guard template, commit/push it, then retry setup.`,
        );
      throw fail(
        "PRODUCTION_GUARD_UNAVAILABLE",
        "Cannot inspect committed production guard files.",
      );
    }
    const file = parseResponse<{ type?: string; encoding?: string; content?: string }>(
      result.stdout,
    );
    if (
      file.type !== "file" ||
      file.encoding !== "base64" ||
      typeof file.content !== "string" ||
      file.content.length > 200_000
    ) {
      throw required("Cannot safely read a committed production guard file.");
    }
    return Buffer.from(file.content, "base64").toString("utf8");
  }
  async emptyRepository() {
    // A masked 404 on the main ref must never turn missing Contents permission
    // into permission to bypass the production mutex.
    const result = await this.gh(["api", `${this.base}/branches?per_page=1`]);
    if (result.code !== 0)
      throw fail(
        "PRODUCTION_GUARD_UNAVAILABLE",
        "Cannot verify an empty repository with Contents read access. No bootstrap bypass is allowed.",
      );
    const branches = parseResponse(result.stdout);
    if (!Array.isArray(branches))
      throw fail(
        "PRODUCTION_GUARD_UNAVAILABLE",
        "Invalid branch listing during initial bootstrap.",
      );
    if (branches.length)
      throw required(
        "Repository is not empty but main is unavailable. Configure main and the production guard before setup.",
      );
  }
  async find(record: LeaseRecord): Promise<GuardRun | undefined> {
    if (record.runId) {
      const run = await this.json<GuardRun>(`${this.base}/actions/runs/${record.runId}`);
      this.verifyRun(run, record);
      return run;
    }
    for (let page = 1; page <= 10; page++) {
      const response = await this.json<{ workflow_runs: GuardRun[] }>(
        `${this.base}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&branch=main&per_page=100&page=${page}`,
      );
      if (!Array.isArray(response.workflow_runs))
        throw fail("PRODUCTION_GUARD_UNAVAILABLE", "Invalid guard run listing.");
      const run = response.workflow_runs.find(
        (item) => item.display_title === title(record.leaseId),
      );
      if (run) {
        this.verifyRun(run, record);
        return run;
      }
      if (response.workflow_runs.length < 100) return;
    }
    throw fail("PRODUCTION_GUARD_UNAVAILABLE", "Guard listing exceeded the bounded search limit.");
  }
  verifyRun(run: GuardRun, record: LeaseRecord) {
    if (
      !Number.isSafeInteger(run?.id) ||
      run.id <= 0 ||
      run.display_title !== title(record.leaseId) ||
      run.path !== WORKFLOW_PATH ||
      run.event !== "workflow_dispatch" ||
      run.head_branch !== "main" ||
      (record.sha && run.head_sha !== record.sha)
    ) {
      throw fail(
        "PRODUCTION_GUARD_IDENTITY_MISMATCH",
        "Guard run identity/commit does not match this setup. No unrelated run was cancelled.",
        undefined,
        false,
      );
    }
    if (
      !Number.isSafeInteger(run.run_attempt) ||
      run.run_attempt < 1 ||
      (record.runAttempt && run.run_attempt !== record.runAttempt)
    ) {
      throw fail(
        "PRODUCTION_GUARD_LOST",
        "The guard run attempt changed. Credential work must not continue across a cancelled/rerun lease.",
      );
    }
  }
  async cancel(record: LeaseRecord) {
    // A changed main SHA blocks credential work, but must not prevent cancelling
    // our own nonce-identified dispatch. Never relax nonce/path/event checks.
    const cleanupRecord = { ...record, sha: undefined, runAttempt: undefined };
    let run = await this.find(cleanupRecord);
    if (!run)
      throw fail(
        "PRODUCTION_GUARD_RECOVERY_REQUIRED",
        "A dispatch may still be pending. Inspect the owned lease ID in status; do not delete the setup journal.",
        { leaseId: record.leaseId },
      );
    if (run.status !== "completed") {
      try {
        await this.call(["api", "--method", "POST", `${this.base}/actions/runs/${run.id}/cancel`]);
      } catch {
        throw fail(
          "PRODUCTION_GUARD_RELEASE_FAILED",
          "Cannot release the owned production guard. Stop setup before manually cancelling this run, or wait for its automatic expiry.",
          { runId: run.id, leaseId: record.leaseId },
        );
      }
      for (let attempt = 0; attempt < 30; attempt++) {
        const updated = await this.find({ ...cleanupRecord, runId: run.id });
        if (!updated)
          throw fail(
            "PRODUCTION_GUARD_RECOVERY_REQUIRED",
            "The owned guard disappeared during cancellation.",
          );
        run = updated;
        if (run.status === "completed") break;
        await this.pause(1_000);
      }
      if (run.status !== "completed")
        throw fail(
          "PRODUCTION_GUARD_RELEASE_FAILED",
          "The owned production guard has not finished cancelling. No deployment was started.",
          { runId: run.id },
        );
    }
    record.state = "released";
    await this.save();
  }
  async recover() {
    const previous = this.journal.productionLease;
    if (previous?.mode !== "github" || ["released", "completed"].includes(previous.state)) return;
    if (!UUID.test(previous.leaseId ?? ""))
      throw fail(
        "PRODUCTION_GUARD_RECOVERY_REQUIRED",
        "Invalid previous lease record; inspect it without deleting credential ownership records.",
      );
    const run = await this.find({ ...previous, sha: undefined, runAttempt: undefined });
    if (run?.status === "completed") {
      previous.state = "completed";
      await this.save();
      return;
    }
    let dead = false;
    if (
      previous.owner?.host === hostname() &&
      Number.isInteger(previous.owner.pid) &&
      previous.owner.pid > 0
    ) {
      try {
        process.kill(previous.owner.pid, 0);
      } catch (error) {
        dead = (error as NodeJS.ErrnoException).code === "ESRCH";
      }
    }
    if (!dead)
      throw fail(
        "PRODUCTION_GUARD_ACTIVE",
        "Another setup may own the recorded guard. Let it finish or confirm the original process has stopped before manual recovery.",
        { leaseId: previous.leaseId, runId: run?.id },
      );
    await this.cancel(previous); // Same host, confirmed dead process; never cancel a foreign owner.
  }
  async acquire() {
    await this.recover();
    const sha = await this.main();
    if (!sha) {
      await this.emptyRepository();
      for (const status of ACTIVE_STATUSES) {
        const runs = await this.json<{ workflow_runs: GuardRun[]; total_count: number }>(
          `${this.base}/actions/runs?branch=main&status=${status}&per_page=1`,
        );
        if (!Array.isArray(runs.workflow_runs))
          throw fail(
            "PRODUCTION_GUARD_UNAVAILABLE",
            "Cannot verify that initial bootstrap is idle.",
          );
        if (runs.workflow_runs.length || runs.total_count > 0)
          throw fail(
            "PRODUCTION_GUARD_ACTIVE",
            "Main is absent but a production run is still active. Wait before bootstrapping.",
          );
      }
      this.record = {
        mode: "bootstrap",
        state: "held",
        acquiredAt: new Date(this.wallClock()).toISOString(),
      };
      this.journal.productionLease = this.record;
      await this.save();
      return;
    }
    const paths = {
      deploy: ".github/workflows/deploy.yml",
      guard: WORKFLOW_PATH,
      script: "scripts/setup-guard.mjs",
      manifest: "resources.json",
    };
    const files: GuardFiles = {
      deploy: await this.content(paths.deploy, sha),
      guard: await this.content(paths.guard, sha),
      script: await this.content(paths.script, sha),
      manifest: await this.content(paths.manifest, sha),
    };
    const expected = {
      script: await readFile(
        new URL("../templates/worker/scripts/setup-guard.mjs", import.meta.url),
        "utf8",
      ),
      guard: await readFile(
        new URL("../templates/worker/.github/workflows/setup-guard.yml", import.meta.url),
        "utf8",
      ),
    };
    validateProductionContracts(files, expected, this.project);
    this.record = {
      mode: "github",
      leaseId: randomUUID(),
      sha,
      state: "dispatching",
      owner: { host: hostname(), pid: process.pid },
    };
    this.journal.productionLease = this.record;
    await this.save(); // Intent is recorded before a potentially ambiguous dispatch response.
    this.owned = true;
    await this.call(
      [
        "api",
        "--method",
        "POST",
        `${this.base}/actions/workflows/${WORKFLOW}/dispatches`,
        "--input",
        "-",
      ],
      JSON.stringify({
        ref: "main",
        inputs: { lease_id: this.record.leaseId, project_id: this.project.id },
      }),
    );
    this.record.state = "waiting";
    await this.save();
    const deadline = this.clock() + 120_000;
    for (let attempt = 0; attempt < 60 && this.clock() < deadline; attempt++) {
      const run = await this.find(this.record);
      if (run) {
        this.record.runId = run.id;
        this.record.runAttempt = run.run_attempt;
        this.record.runUrl = `https://github.com/${this.repo}/actions/runs/${run.id}`;
        await this.save();
        if (run.status === "completed")
          throw fail(
            "PRODUCTION_GUARD_LOST",
            "Guard ended or was superseded while waiting. No credentials were changed.",
          );
        const step = await this.holdingStep(run);
        if (step) {
          const age = this.wallClock() - Date.parse(step.started_at);
          if (!Number.isFinite(age) || age < -60_000 || age > HOLD_MS - MUTATION_BUDGET_MS) {
            throw fail(
              "PRODUCTION_GUARD_EXPIRING",
              "Guard age or local clock cannot be verified safely. Retry with a fresh lease.",
            );
          }
          this.deadline = this.clock() + Math.min(LOCAL_WINDOW_MS, HOLD_MS - Math.max(0, age));
          this.record.state = "held";
          this.record.expiresAt = new Date(
            this.wallClock() + (this.deadline - this.clock()),
          ).toISOString();
          await this.save();
          return;
        }
      }
      await this.pause(2_000);
    }
    throw fail(
      "PRODUCTION_GUARD_TIMEOUT",
      "Timed out waiting for production concurrency. Existing deployments were not cancelled; retry after they finish.",
    );
  }
  async holdingStep(run: GuardRun) {
    if (run.status !== "in_progress") return;
    const result = await this.json<{ jobs: GuardJob[] }>(
      `${this.base}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`,
    );
    if (!Array.isArray(result.jobs))
      throw fail("PRODUCTION_GUARD_UNAVAILABLE", "Invalid guard job status.");
    const job = result.jobs.find((job) => job.name === "Hold production lease");
    if (
      job?.status !== "in_progress" ||
      !job.steps?.some(
        (step) => step.name === "Validate lease request" && step.conclusion === "success",
      )
    )
      return;
    return job.steps.find(
      (step) =>
        step.name === "Hold production lease" && step.status === "in_progress" && step.started_at,
    );
  }
  budget() {
    if (this.clock() + MUTATION_BUDGET_MS >= this.deadline) {
      throw fail(
        "PRODUCTION_GUARD_EXPIRING",
        "Setup stopped before its safety window expired. Rerun setup; old credentials were not deliberately revoked outside the lease.",
      );
    }
  }
  async assertHeld() {
    if (this.record?.state !== "held")
      throw fail("PRODUCTION_GUARD_LOST", "No production lease is held.");
    if (this.record.mode === "bootstrap") {
      if (await this.main())
        throw fail(
          "PRODUCTION_GUARD_REQUIRED",
          "Main appeared during initial bootstrap. Stop pushing, install/verify the guard, and rerun setup.",
        );
      await this.emptyRepository();
      return;
    }
    this.budget();
    const run = await this.find(this.record);
    if (!run || !(await this.holdingStep(run)))
      throw fail(
        "PRODUCTION_GUARD_LOST",
        "The setup guard is no longer holding production. Credential changes stopped; do not cancel guards while setup runs.",
      );
    this.budget(); // Status queries consume time too.
  }
  async release() {
    if (!this.record) return;
    if (this.record.mode === "bootstrap") {
      this.record.state = "released";
      await this.save();
      return;
    }
    if (this.owned) await this.cancel(this.record);
  }
}

/**
 * Keep the production guard until the operation settles, including failures.
 * Cleanup diagnostics augment known errors without exposing raw tool output.
 */
export async function withProductionLease<T>(
  config: LeaseConfig,
  operation: (assertHeld: () => Promise<void>) => Promise<T>,
): Promise<T> {
  const lease = new ProductionLease(config);
  let primaryError;
  try {
    await lease.acquire();
    return await operation(() => lease.assertHeld());
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    try {
      await lease.release();
    } catch (error) {
      // Cleanup failure must prevent reporting success even after a return.
      if (!primaryError) {
        // eslint-disable-next-line no-unsafe-finally
        throw error;
      }
      if (!(primaryError instanceof StackError)) {
        // Replace an unknown error with a safe, actionable cleanup diagnostic.
        // eslint-disable-next-line no-unsafe-finally
        throw fail(
          "PRODUCTION_GUARD_RELEASE_FAILED",
          "Setup failed and its guard could not be released. Inspect the owned run before retrying.",
          { leaseId: lease.record?.leaseId, runId: lease.record?.runId },
        );
      }
      primaryError.details = {
        ...primaryError.details,
        guardCleanupError:
          error instanceof StackError ? error.code : "PRODUCTION_GUARD_RELEASE_FAILED",
        leaseId: lease.record?.leaseId,
        guardRunId: lease.record?.runId,
      };
    }
  }
}
