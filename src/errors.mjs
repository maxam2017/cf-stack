import { readFileSync } from "node:fs";

const metadata = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
export const VERSION = metadata.version;
export const DOCS = `${metadata.homepage}/v${VERSION}`;

export class StackError extends Error {
  constructor(code, message, { exitCode = 1, retryable = false, details, guide = "troubleshooting" } = {}) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
    this.retryable = retryable;
    this.details = details;
    this.documentation = `${DOCS}/${guide}.html`;
  }
}

export function requireValue(condition, message) {
  if (!condition) throw new StackError("INVALID_INPUT", message, { exitCode: 2, guide: "cli" });
}

export function errorResult(error) {
  const known = error instanceof StackError;
  return {
    schemaVersion: 1,
    ok: false,
    error: {
      code: known ? error.code : "INTERNAL_ERROR",
      message: known ? error.message : "Unexpected failure. No credentials are included in this diagnostic.",
      retryable: known ? error.retryable : false,
      ...(known && error.details ? { details: error.details } : {}),
      documentation: known ? error.documentation : `${DOCS}/troubleshooting.html`,
    },
  };
}
