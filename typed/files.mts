/**
 * Local persistence and process locks, not cloud state locking.
 * Callers must keep credentials out of JSON journals and lock metadata.
 */
import { open, mkdir, readFile, rename, lstat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { StackError } from "./errors.mjs";

/** Deserialization only. The caller validates the expected on-disk schema. */
export async function readJson<T = unknown>(path: string): Promise<T | undefined> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || !stat.isFile())
      throw new StackError("UNSAFE_PATH", `Refusing non-regular file: ${path}`, { exitCode: 6 });
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    if (error instanceof SyntaxError)
      throw new StackError("INVALID_JSON", `Invalid JSON: ${path}`, { exitCode: 2 });
    throw error;
  }
}

export async function atomicJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink())
      throw new StackError("UNSAFE_PATH", `Refusing symlink: ${path}`, { exitCode: 6 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const temp = `${path}.${randomUUID()}.tmp`;
  const file = await open(temp, "wx", 0o600);
  try {
    await file.writeFile(`${JSON.stringify(value, null, 2)}\n`);
    await file.sync();
  } finally {
    await file.close();
  }
  try {
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

/**
 * Serialize local mutations. Only a provably dead process on this host permits
 * automatic recovery; an unfamiliar host or inaccessible PID is not proof.
 */
export async function withLock<T>(
  root: string,
  name: string,
  operation: () => Promise<T>,
): Promise<T> {
  const dir = join(root, ".cf-stack");
  await mkdir(dir, { recursive: true });
  if ((await lstat(dir)).isSymbolicLink())
    throw new StackError("UNSAFE_PATH", "Refusing symlinked .cf-stack directory", { exitCode: 6 });
  const path = join(dir, `${name}.lock`);
  let lock;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      lock = await open(path, "wx", 0o600);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const owner = await readJson<{ host?: string; pid: number }>(path);
      let stale = false;
      if (owner?.host === hostname() && Number.isInteger(owner.pid) && owner.pid > 0) {
        try {
          process.kill(owner.pid, 0);
        } catch (error) {
          stale = (error as NodeJS.ErrnoException).code === "ESRCH";
        }
      }
      if (!stale)
        throw new StackError(
          "OPERATION_LOCKED",
          `Another ${name} operation may be running. Check .cf-stack/${name}.lock before removing a stale lock.`,
          { exitCode: 7, retryable: true },
        );
      await unlink(path);
    }
  }
  if (!lock)
    throw new StackError("OPERATION_LOCKED", "Could not acquire project lock", {
      exitCode: 7,
      retryable: true,
    });
  await lock.writeFile(JSON.stringify({ pid: process.pid, host: hostname() }));
  try {
    return await operation();
  } finally {
    await lock.close();
    await unlink(path).catch(() => {});
  }
}
