#!/usr/bin/env node
import { main } from "../src/cli.mjs";
import { errorResult } from "../src/errors.mjs";

try {
  await main(process.argv.slice(2));
} catch (error) {
  const result = errorResult(error);
  if (process.argv.includes("--json")) process.stdout.write(`${JSON.stringify(result)}\n`);
  else {
    process.stderr.write(
      `${result.error.code}: ${result.error.message}\n${result.error.documentation}\n`,
    );
    if (result.error.details)
      process.stderr.write(`${JSON.stringify(result.error.details, null, 2)}\n`);
  }
  process.exitCode = error.exitCode ?? 1;
}
