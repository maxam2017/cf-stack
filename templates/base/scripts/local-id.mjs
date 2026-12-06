import { createHash } from "node:crypto";

// Stable local-only IDs keep cf dev and cf's local D1 migration commands aligned.
// Deployment always requires real Terraform output instead.
export function localId(projectId, binding, type) {
  const hex = createHash("sha256").update(`${projectId}:${binding}`).digest("hex");
  return type === "d1"
    ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
    : hex.slice(0, 32);
}
