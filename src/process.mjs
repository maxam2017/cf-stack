import { spawn } from "node:child_process";
import { StackError } from "./errors.mjs";

// Never include subprocess output in errors: API responses may contain credentials.
export function run(command, args = [], { cwd, env, input, timeout = 120_000, allowFailure = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, CF_SEND_TELEMETRY: "false", ...env },
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
    });
    const stdout = [];
    const stderr = [];
    let size = 0;
    let overflow = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, timeout);
    const hardStop = setTimeout(() => child.kill("SIGKILL"), timeout + 5_000);
    hardStop.unref();
    function collect(target, chunk) {
      size += chunk.length;
      if (size > 16 * 1024 * 1024) { overflow = true; child.kill("SIGTERM"); return; }
      target.push(chunk);
    }
    child.stdout.on("data", (chunk) => collect(stdout, chunk));
    child.stderr.on("data", (chunk) => collect(stderr, chunk));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.on("error", () => {
      clearTimeout(timer);
      clearTimeout(hardStop);
      reject(new StackError("MISSING_TOOL", `Cannot start ${command.split("/").at(-1)}. Install the documented prerequisites.`, { exitCode: 4, guide: "getting-started" }));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(hardStop);
      const result = { code, stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") };
      if (!allowFailure && (code !== 0 || overflow || timedOut)) {
        reject(new StackError("COMMAND_FAILED", `A subprocess failed${timedOut ? " (timeout)" : ""}. Its potentially sensitive output was withheld. See the recovery guide.`, {
          exitCode: 5, retryable: true, details: { tool: command.split("/").at(-1), exitCode: code },
        }));
      } else resolve(result);
    });
  });
}

export function parseResponse(text) {
  try { return JSON.parse(text); } catch {
    throw new StackError("INVALID_TOOL_RESPONSE", "A tool returned non-JSON output. Verify the pinned cf version and GitHub CLI authentication.", { exitCode: 5 });
  }
}

export function resultArray(response) {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.result)) return response.result;
  throw new StackError("INVALID_TOOL_RESPONSE", "Expected a JSON result array", { exitCode: 5 });
}
