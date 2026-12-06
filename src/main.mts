/** Executable boundary: preserve stdout JSON and sanitize unexpected failures. */
import { main } from "./cli.mjs";
import { errorResult, StackError } from "./errors.mjs";
import { envFailure } from "./env-commands.mjs";

try {
  await main(process.argv.slice(2));
} catch (error) {
  const classified = envFailure(error);
  const result = errorResult(classified);
  if (process.argv.includes("--json")) process.stdout.write(`${JSON.stringify(result)}\n`);
  else {
    process.stderr.write(
      `${result.error.code}: ${result.error.message}\n${result.error.documentation}\n`,
    );
    if (result.error.details)
      process.stderr.write(`${JSON.stringify(result.error.details, null, 2)}\n`);
  }
  process.exitCode = classified instanceof StackError ? classified.exitCode : 1;
}
