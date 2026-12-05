/**
 * Public error boundary. Only explicitly classified, nonsecret diagnostics may
 * reach stdout JSON; unexpected exceptions must never expose their messages.
 */
import { readFileSync } from "node:fs";

// Emitted to dist/, one directory below the package metadata.
const metadata = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
  homepage: string;
};
export const VERSION = metadata.version;
export const DOCS = `${metadata.homepage}/v${VERSION}`;

export interface ErrorOptions {
  exitCode?: number;
  retryable?: boolean;
  /** Caller must supply nonsecret metadata, never raw tool output. */
  details?: Record<string, unknown>;
  guide?: string;
}

export interface ErrorResult {
  schemaVersion: 1;
  ok: false;
  error: {
    code: string;
    message: string;
    retryable: boolean;
    details?: Record<string, unknown>;
    documentation: string;
  };
}

export class StackError extends Error {
  code: string;
  exitCode: number;
  retryable: boolean;
  details: Record<string, unknown> | undefined;
  documentation: string;

  constructor(
    code: string,
    message: string,
    { exitCode = 1, retryable = false, details, guide = "troubleshooting" }: ErrorOptions = {},
  ) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
    this.retryable = retryable;
    this.details = details;
    this.documentation = `${DOCS}/${guide}.html`;
  }
}

export function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new StackError("INVALID_INPUT", message, { exitCode: 2, guide: "cli" });
}

export function errorResult(error: unknown): ErrorResult {
  const known = error instanceof StackError;
  return {
    schemaVersion: 1,
    ok: false,
    error: {
      code: known ? error.code : "INTERNAL_ERROR",
      message: known
        ? error.message
        : "Unexpected failure. No credentials are included in this diagnostic.",
      retryable: known ? error.retryable : false,
      ...(known && error.details ? { details: error.details } : {}),
      documentation: known ? error.documentation : `${DOCS}/troubleshooting.html`,
    },
  };
}
