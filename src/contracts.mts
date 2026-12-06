/**
 * Nonsecret persistence contracts shared by setup, status and lease recovery.
 * Never add token values, private keys or raw subprocess output to these types.
 */
import type { Manifest } from "./manifest.mjs";
import type { RunResult } from "./process.mjs";

/** GitHub owner/name target accepted by setup and `env ci-key`. */
export const REPO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export interface PackageJson {
  [key: string]: unknown;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}
export interface PermissionGroup {
  id: string;
  name: string;
  is_selectable?: boolean;
}
export interface TokenRecord {
  name: string;
  id?: string;
  status: "pending" | "delivered";
  fingerprint: string;
  previous?: { id: string };
}
export interface LeaseRecord {
  mode: "bootstrap" | "github";
  state: "dispatching" | "waiting" | "held" | "released" | "completed";
  leaseId?: string;
  sha?: string;
  owner?: { host: string; pid: number };
  runId?: number;
  runAttempt?: number;
  runUrl?: string;
  acquiredAt?: string;
  expiresAt?: string;
}
export interface SetupJournal {
  schemaVersion: 1;
  projectId: string;
  account: string;
  repo: string;
  bucket: string;
  visibility: Manifest["project"]["visibility"];
  steps: Record<string, { completedAt: string }>;
  tokens: Record<string, TokenRecord>;
  auth?: { method: "bootstrap-token" | "oauth" };
  permissionGroups?: PermissionGroup[];
  bucketIntent?: { name: string; createdAt: string };
  url?: string;
  deployment?: { sha: string; requestedAt: string; runId?: number; runUrl?: string };
  productionLease?: LeaseRecord;
}
export interface LeaseConfig {
  repo: string;
  project: Pick<Manifest["project"], "name" | "id">;
  journal: Pick<SetupJournal, "productionLease">;
  save: () => Promise<void>;
  gh: (args: string[], input?: string) => Promise<RunResult>;
  pause?: (milliseconds: number) => Promise<unknown>;
  clock?: () => number;
  wallClock?: () => number;
}
export interface GuardRun {
  id: number;
  display_title: string;
  path: string;
  event: string;
  head_branch: string;
  head_sha: string;
  run_attempt: number;
  status: string;
}
export interface GuardStep {
  name: string;
  status: string;
  conclusion?: string;
  started_at: string;
}
export interface GuardJob {
  name: string;
  status: string;
  steps?: GuardStep[];
}
export interface GuardFiles {
  deploy: string;
  guard: string;
  script: string;
  manifest: string;
}
