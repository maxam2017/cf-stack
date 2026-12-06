/**
 * Bounded, shell-free subprocess transport. Raw output is returned only to the
 * caller for parsing; errors deliberately withhold it because it may be secret.
 */
import { spawn } from "node:child_process";
import { StackError } from "./errors.mjs";
import { credentialFreeEnvironment } from "./envfile.mjs";

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string | Uint8Array;
  timeout?: number;
  allowFailure?: boolean;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function run(
  command: string,
  args: string[] = [],
  { cwd, env, input, timeout = 120_000, allowFailure = false }: RunOptions = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...credentialFreeEnvironment(), CF_SEND_TELEMETRY: "false", ...env },
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let size = 0;
    let overflow = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeout);
    // Escalate if the process ignores SIGTERM; do not keep Node alive just for it.
    const hardStop = setTimeout(() => child.kill("SIGKILL"), timeout + 5_000);
    hardStop.unref();
    function collect(target: Buffer[], chunk: Buffer) {
      size += chunk.length;
      if (size > 16 * 1024 * 1024) {
        overflow = true;
        child.kill("SIGTERM");
        return;
      }
      target.push(chunk);
    }
    child.stdout.on("data", (chunk: Buffer) => collect(stdout, chunk));
    child.stderr.on("data", (chunk: Buffer) => collect(stderr, chunk));
    // Early process exit can close stdin before secret input has been consumed.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.on("error", () => {
      clearTimeout(timer);
      clearTimeout(hardStop);
      reject(
        new StackError(
          "MISSING_TOOL",
          `Cannot start ${command.split("/").at(-1)}. Install the documented prerequisites.`,
          { exitCode: 4, guide: "getting-started" },
        ),
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(hardStop);
      const result = {
        code,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      };
      if (!allowFailure && (code !== 0 || overflow || timedOut)) {
        reject(
          new StackError(
            "COMMAND_FAILED",
            `A subprocess failed${timedOut ? " (timeout)" : ""}. Its potentially sensitive output was withheld. See the recovery guide.`,
            {
              exitCode: 5,
              retryable: true,
              details: { tool: command.split("/").at(-1), exitCode: code },
            },
          ),
        );
      } else resolve(result);
    });
  });
}

// Parsing is not validation. Default to unknown; explicit type arguments describe
// the pinned transport schema, and callers retain their runtime safety checks.
export function parseResponse<T = unknown>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new StackError(
      "INVALID_TOOL_RESPONSE",
      "A tool returned non-JSON output. Verify the pinned cf version and GitHub CLI authentication.",
      { exitCode: 5 },
    );
  }
}

/** Accept the two envelope shapes used by the pinned cloud command-line tools. */
export function resultArray<T = unknown>(response: unknown): T[] {
  if (Array.isArray(response)) return response as T[];
  if (
    response !== null &&
    typeof response === "object" &&
    "result" in response &&
    Array.isArray(response.result)
  )
    return response.result as T[];
  throw new StackError("INVALID_TOOL_RESPONSE", "Expected a JSON result array", { exitCode: 5 });
}
