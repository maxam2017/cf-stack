// Copied into generated projects as scripts/env.mjs: no dependency on cf-stack.
// Values are never logged, returned in reports or included in error messages.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  open,
  link,
  unlink,
  realpath,
} from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Loaded on demand: reporting and parsing work even before `npm install`, and
// deployments without a sealed environment never need the crypto module.
const loadAge = () => import("age-encryption");

export class EnvError extends Error {
  code: string;
  details: Record<string, unknown> | undefined;
  constructor(
    code: string,
    message: string,
    { details }: { details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = "EnvError";
    this.code = code;
    this.details = details;
  }
}

export const ENV_FILES = {
  plain: ".env",
  local: ".env.local",
  sealed: ".env.age",
  recipients: ".env.recipients",
  meta: ".env.age.meta.json",
};

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SERVER_NAME = /^[A-Z][A-Z0-9_]{0,62}$/;
const PUBLIC_PREFIX = "VITE_";
const MIN_LEAK_LENGTH = 8;

/** Shared with the CLI runner and generated deploy scripts; overrides are opt-in. */
export function credentialFreeEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env = { ...source };
  for (const name of [
    "CF_STACK_BOOTSTRAP_TOKEN",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_API_KEY",
    "CF_STACK_AGE_KEY",
    "CF_STACK_AGE_KEY_FILE",
    "AGE_KEY",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "CF_STACK_WORKER_SECRETS",
    "CF_STACK_STAGING_APP_VALUES",
  ])
    delete env[name];
  return env;
}

export const isPublicName = (name: string) => name.startsWith(PUBLIC_PREFIX);
export const isValidName = (name: string) => NAME.test(name);
export const isServerName = (name: string) => SERVER_NAME.test(name) && !isPublicName(name);

export const projectPaths = (root: string) => {
  const base = resolve(root);
  return Object.fromEntries(
    Object.entries(ENV_FILES).map(([key, file]) => [key, join(base, file)]),
  );
};

export async function fileExists(path: string) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1)
      throw new EnvError("UNSAFE_PATH", "Managed files must be regular files with a single link.");
    if ((await lstat(dirname(resolve(path)))).isSymbolicLink())
      throw new EnvError("UNSAFE_PATH", "Refusing a linked managed-file directory.");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function readText(path: string) {
  if (!(await fileExists(path))) return undefined;
  // Validate the opened inode too: a prior lstat alone is vulnerable to replacement.
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1)
      throw new EnvError("UNSAFE_PATH", "Refusing a non-regular or linked managed file.");
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

/**
 * Never truncate/chmod a destination path: it could have become a link.
 * Write a private, exclusive temporary inode and atomically replace the entry.
 * Directory replacement by another process with the same OS authority is not
 * sandboxed by Node's path APIs; run only in trusted, non-concurrently-edited dirs.
 */
export async function writeManagedFile(
  path: string,
  content: string | Uint8Array,
  { overwrite = true, mode = 0o600 }: { overwrite?: boolean; mode?: number } = {},
) {
  const parentPath = dirname(resolve(path));
  const parentInfo = await lstat(parentPath);
  if (parentInfo.isSymbolicLink() || !parentInfo.isDirectory())
    throw new EnvError("UNSAFE_PATH", "Refusing a linked managed-file directory.");
  const parent = await realpath(parentPath);
  const destination = join(parent, basename(path));
  await fileExists(destination); // Reject unsafe entries, including dangling links.
  // Keep .env temporaries under .env.* so interrupted writes remain gitignored.
  const temp = join(parent, `${basename(path)}.${randomBytes(16).toString("hex")}.tmp`);
  const file = await open(
    temp,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    mode,
  );
  try {
    await file.writeFile(content);
    await file.sync();
    await file.close();
    await fileExists(destination);
    if (overwrite) await rename(temp, destination);
    else await link(temp, destination); // Atomic no-clobber publication for new files.
  } finally {
    await file.close().catch(() => {});
    await unlink(temp).catch(() => {});
  }
}

function findClosing(body: string, quote: string) {
  for (let index = 0; index < body.length; index++) {
    if (quote === '"' && body[index] === "\\") {
      index++;
      continue;
    }
    if (body[index] === quote) return index;
  }
  return -1;
}

function unescapeDouble(value: string) {
  return value.replace(
    /\\(n|r|t|\\|"|\$)/g,
    (_, code: string) =>
      (({ n: "\n", r: "\r", t: "\t", "\\": "\\", '"': '"', $: "$" }) as Record<string, string>)[
        code
      ],
  );
}

/** Returns [{ key, start, end }] line ranges for every assignment, including multi-line values. */
function scanEntries(lines: string[]) {
  const ranges = [];
  let index = 0;
  while (index < lines.length) {
    const start = index;
    let line = lines[index].trimStart();
    if (!line || line.startsWith("#")) {
      index++;
      continue;
    }
    if (line.startsWith("export ")) line = line.slice(7).trimStart();
    const equals = line.indexOf("=");
    if (equals === -1) {
      index++;
      continue;
    }
    const key = line.slice(0, equals).trim();
    if (!NAME.test(key)) {
      index++;
      continue;
    }
    const raw = line.slice(equals + 1).trimStart();
    index++;
    if (raw.startsWith('"') || raw.startsWith("'")) {
      const quote = raw[0];
      let body = raw.slice(1);
      while (findClosing(body, quote) === -1 && index < lines.length) {
        body += `\n${lines[index]}`;
        index++;
      }
    }
    ranges.push({ key, start, end: index });
  }
  return ranges;
}

/** Parse dotenv syntax. Returns a Map; values are never included in errors. */
export function parseEnv(text?: string) {
  const values = new Map<string, string>();
  if (!text) return values;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (const { key, start, end } of scanEntries(lines)) {
    const first = lines[start].trimStart().replace(/^export\s+/, "");
    const raw = first.slice(first.indexOf("=") + 1).trimStart();
    let value;
    if (raw.startsWith('"')) {
      value = unescapeDouble(raw.slice(1, findClosing(raw.slice(1), '"')));
    } else if (raw.startsWith("'")) {
      value = raw.slice(1, findClosing(raw.slice(1), "'"));
    } else {
      value = raw.replace(/\s+#.*$/, "").trimEnd();
    }
    if (end > start + 1 && (raw.startsWith('"') || raw.startsWith("'"))) {
      const quote = raw[0];
      const joined = [raw.slice(1), ...lines.slice(start + 1, end)].join("\n");
      const closing = findClosing(joined, quote);
      value = quote === '"' ? unescapeDouble(joined.slice(0, closing)) : joined.slice(0, closing);
    }
    if (values.has(key))
      throw new EnvError(
        "DUPLICATE_ENV",
        `${key} is defined more than once in .env; keep one entry.`,
      );
    values.set(key, value);
  }
  return values;
}

export function formatValue(value: string) {
  if (value === "") return "";
  if (/^[^\s#'"\\$`]+$/.test(value)) return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t").replace(/\$/g, "\\$")}"`;
}

/** Replace or append one key while preserving comments and ordering. */
export function setEnvLine(text: string | undefined, key: string, value: string) {
  const line = `${key}=${formatValue(value)}`;
  const source = (text ?? "").replace(/\r\n?/g, "\n");
  const lines = source ? source.split("\n") : [];
  const ranges = scanEntries(lines).filter((entry) => entry.key === key);
  if (!ranges.length) {
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    lines.push(line, "");
    return lines.join("\n");
  }
  const first = ranges[0];
  for (const range of [...ranges].reverse()) {
    lines.splice(range.start, range.end - range.start, ...(range === first ? [line] : []));
  }
  return lines.join("\n");
}

export function removeEnvLine(text: string | undefined, key: string) {
  const lines = (text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const ranges = scanEntries(lines)
    .filter((entry) => entry.key === key)
    .reverse();
  for (const range of ranges) lines.splice(range.start, range.end - range.start);
  return lines.join("\n");
}

export function readRecipients(text?: string) {
  return (text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .flatMap((line) => line.split(/\s+/))
    .filter(Boolean);
}

export function recipientsHash(recipients: string[]) {
  return `sha256:${createHash("sha256")
    .update([...recipients].sort().join("\n"))
    .digest("hex")}`;
}

export function configRoot() {
  return process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
}

export function identityPath() {
  return process.env.CF_STACK_AGE_KEY_FILE ?? join(configRoot(), "cf-stack", "age.key");
}

function identityLines(raw: string) {
  return raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

export async function readIdentity() {
  if (process.env.CF_STACK_AGE_KEY) return identityLines(process.env.CF_STACK_AGE_KEY);
  const raw = await readText(identityPath());
  return raw ? identityLines(raw) : [];
}

export async function generateIdentityFile({ path = identityPath(), force = false } = {}) {
  const exists = await fileExists(path);
  if (!force && exists) {
    throw new EnvError(
      "KEY_EXISTS",
      `An age identity already exists at ${path}. Reusing it protects existing .env.age files; back it up instead of replacing it.`,
    );
  }
  const age = await loadAge();
  const identity = await age.generateIdentity();
  const recipient = await age.identityToRecipient(identity);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeManagedFile(path, `${identity}\n`, { overwrite: force });
  return { path, recipient };
}

export async function generateTransientIdentity() {
  const age = await loadAge();
  const identity = await age.generateIdentity();
  const recipient = await age.identityToRecipient(identity);
  return { identity, recipient };
}

export async function identityRecipient(identity: string) {
  const age = await loadAge();
  return age.identityToRecipient(identity);
}

export async function sealedEnvExists(root: string) {
  return fileExists(projectPaths(root).sealed);
}

export async function readEnvFile(root: string) {
  return readText(projectPaths(root).plain);
}

export async function sealEnv({
  root,
  dryRun = false,
  allowPublic = false,
}: {
  root: string;
  dryRun?: boolean;
  allowPublic?: boolean;
}) {
  const paths = projectPaths(root);
  await fileExists(paths.sealed);
  await fileExists(paths.meta);
  if (!allowPublic && (await readProjectVisibility(root)) === "public") {
    throw new EnvError(
      "PUBLIC_REPOSITORY",
      "Refusing to seal an environment in a public repository. Review the exposure, then pass --allow-public explicitly.",
    );
  }
  const plain = await readText(paths.plain);
  if (plain === undefined)
    throw new EnvError(
      "NO_ENV_FILE",
      "No .env file to seal. Create one first, or run `npm run env:unseal` on another machine.",
    );
  if (gitTracked(root, ENV_FILES.plain)) {
    throw new EnvError(
      "ENV_TRACKED",
      ".env is tracked by git. Remove it from the index before sealing; only .env.age may be committed.",
    );
  }
  const values = parseEnv(plain);
  const recipients = readRecipients(await readText(paths.recipients));
  if (!recipients.length)
    throw new EnvError(
      "NO_RECIPIENTS",
      "No age recipients in .env.recipients. Run `cf-stack env keygen` first.",
    );
  const keys = [...values.keys()];
  const hash = recipientsHash(recipients);
  if (dryRun) return { dryRun: true, keys, recipients: recipients.length, recipientsHash: hash };
  const age = await loadAge();
  const encrypter = new age.Encrypter();
  for (const recipient of recipients) encrypter.addRecipient(recipient);
  const armored = age.armor.encode(await encrypter.encrypt(plain));
  await writeManagedFile(paths.sealed, `${armored}\n`);
  const meta = { version: 1, sealedAt: new Date().toISOString(), recipientsHash: hash, keys };
  await writeManagedFile(paths.meta, `${JSON.stringify(meta, null, 2)}\n`);
  return { dryRun: false, keys, recipients: recipients.length, recipientsHash: hash };
}

async function unsealToText(path: string, identities: string[]) {
  const armored = await readText(path);
  if (armored === undefined) throw new EnvError("NO_SEALED_ENV", "No .env.age found.");
  const age = await loadAge();
  const decrypter = new age.Decrypter();
  for (const identity of identities) decrypter.addIdentity(identity);
  try {
    return await decrypter.decrypt(age.armor.decode(armored), "text");
  } catch {
    throw new EnvError(
      "DECRYPT_FAILED",
      "This identity cannot decrypt .env.age. Ask a teammate to seal again with your recipient, or restore the correct key.",
    );
  }
}

export async function unsealEnv({
  root,
  force = false,
  dryRun = false,
}: {
  root: string;
  force?: boolean;
  dryRun?: boolean;
}) {
  const paths = projectPaths(root);
  const exists = await fileExists(paths.plain);
  if (!force && exists) {
    throw new EnvError(
      "ENV_EXISTS",
      "A .env file already exists. Move it aside, or pass --force to replace it.",
    );
  }
  const identities = await readIdentity();
  if (!identities.length) {
    throw new EnvError(
      "NO_IDENTITY",
      `No age identity found. Set CF_STACK_AGE_KEY or restore ${identityPath()} from your password manager.`,
    );
  }
  const text = await unsealToText(paths.sealed, identities);
  const keys = [...parseEnv(text).keys()];
  if (dryRun) return { dryRun: true, keys };
  await writeManagedFile(paths.plain, text, { overwrite: force });
  return { dryRun: false, keys };
}

export interface EnvMeta {
  version?: number;
  sealedAt?: string;
  recipientsHash?: string;
  keys?: string[];
}
export async function readMeta(root: string): Promise<EnvMeta | undefined> {
  const raw = await readText(projectPaths(root).meta);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as EnvMeta;
  } catch {
    return undefined;
  }
}

export async function readDeclaredSecrets(root: string): Promise<string[]> {
  const raw = await readText(join(resolve(root), "resources.json"));
  if (!raw) return [];
  try {
    const manifest = JSON.parse(raw) as { secrets?: unknown };
    return Array.isArray(manifest.secrets)
      ? manifest.secrets.filter((name): name is string => typeof name === "string")
      : [];
  } catch {
    return [];
  }
}

export async function readProjectVisibility(
  root: string,
): Promise<"public" | "private" | undefined> {
  const raw = await readText(join(resolve(root), "resources.json"));
  if (!raw) return undefined;
  try {
    const visibility = (JSON.parse(raw) as { project?: { visibility?: unknown } }).project
      ?.visibility;
    return visibility === "public" || visibility === "private" ? visibility : undefined;
  } catch {
    return undefined;
  }
}

function gitTracked(root: string, file: string) {
  const result = spawnSync("git", ["ls-files", "--error-unmatch", "--", file], {
    env: credentialFreeEnvironment(),
    cwd: resolve(root),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 10_000,
  });
  return result.status === 0 && Boolean(result.stdout.trim());
}

async function walk(dir: string, files: string[] = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path, files);
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

/** Returns file names only, never the matching values. */
export async function scanBuilt(root: string, secrets: Record<string, unknown>) {
  const values = [
    ...new Set(
      Object.values(secrets).filter(
        (value): value is string => typeof value === "string" && value.length >= MIN_LEAK_LENGTH,
      ),
    ),
  ];
  if (!values.length) return [];
  const rootPath = resolve(root);
  const files: string[] = [];
  for (const relative of [".cloudflare/output", "dist"])
    await walk(join(rootPath, relative), files);
  const found = [];
  for (const file of files) {
    const content = await readFile(file).catch(() => undefined);
    if (!content) continue;
    if (values.some((value) => content.includes(value)))
      found.push(file.slice(rootPath.length + 1));
  }
  return found;
}

export async function readSealedValues(root: string, identities: string[]) {
  return parseEnv(await unsealToText(projectPaths(root).sealed, identities));
}

export interface EnvReport {
  sealed: boolean;
  identity: boolean;
  recipients: number;
  recipientsChanged: boolean;
  tracked: boolean;
  declared: string[];
  missing: string[];
  undeclared: string[];
  changed: string[];
  added: string[];
  removed: string[];
  clientLeaks: string[];
  warnings: string[];
  errors: string[];
}
export async function checkEnv({ root, built = false }: { root: string; built?: boolean }) {
  const paths = projectPaths(root);
  const report: EnvReport = {
    sealed: await fileExists(paths.sealed),
    identity: false,
    recipients: 0,
    recipientsChanged: false,
    tracked: gitTracked(root, ENV_FILES.plain),
    declared: await readDeclaredSecrets(root),
    missing: [],
    undeclared: [],
    changed: [],
    added: [],
    removed: [],
    clientLeaks: [],
    warnings: [],
    errors: [],
  };
  const recipients = readRecipients(await readText(paths.recipients));
  report.recipients = recipients.length;
  if (!recipients.length)
    report.errors.push("No age recipients in .env.recipients; run `cf-stack env keygen`.");
  const identities = await readIdentity();
  report.identity = identities.length > 0;

  const plain = await readText(paths.plain);
  const values = plain === undefined ? new Map<string, string>() : parseEnv(plain);
  if (plain === undefined && !report.sealed)
    report.warnings.push("No .env or .env.age yet; run `cf-stack env init` and fill .env.");
  if (report.tracked)
    report.errors.push(
      ".env is tracked by git. Remove it from the index; only .env.age may be committed.",
    );
  if (!report.sealed)
    report.warnings.push("No .env.age yet; run `npm run env:seal` before committing.");
  if (report.sealed && !report.identity)
    report.warnings.push(
      "No local age identity; cannot verify .env against .env.age. Restore the key or set CF_STACK_AGE_KEY.",
    );

  const declared = new Set(report.declared);
  for (const name of declared) if (!values.has(name)) report.missing.push(name);
  for (const name of values.keys()) {
    if (isPublicName(name) || declared.has(name)) continue;
    if (!isValidName(name) || name.startsWith("CF_STACK_")) {
      report.errors.push(`${name} is not a valid application secret name.`);
      continue;
    }
    report.undeclared.push(name);
  }
  if (report.undeclared.length)
    report.warnings.push(
      "Undeclared server keys in .env will not reach the Worker; declare them with `cf-stack add secret NAME`.",
    );

  const meta = await readMeta(root);
  if (meta?.recipientsHash && meta.recipientsHash !== recipientsHash(recipients)) {
    report.recipientsChanged = true;
    report.warnings.push(
      "Recipients changed since the last seal; run `npm run env:seal` so every recipient can decrypt.",
    );
  }

  if (report.sealed && report.identity) {
    let sealedValues;
    try {
      sealedValues = await readSealedValues(root, identities);
    } catch {
      report.errors.push(".env.age cannot be decrypted with the available identity.");
    }
    if (sealedValues) {
      for (const [name, value] of values) {
        if (!sealedValues.has(name)) report.added.push(name);
        else if (sealedValues.get(name) !== value) report.changed.push(name);
      }
      for (const name of sealedValues.keys()) if (!values.has(name)) report.removed.push(name);
      if (report.added.length || report.changed.length || report.removed.length) {
        report.warnings.push(
          "`.env` differs from `.env.age`; run `npm run env:seal` to update the sealed file.",
        );
      }
    }
  }

  if (built && report.identity && report.sealed) {
    const sealedValues = await readSealedValues(root, identities).catch(() => undefined);
    if (sealedValues) {
      const secrets = Object.fromEntries(
        report.declared
          .filter((name) => sealedValues.has(name))
          .map((name) => [name, sealedValues.get(name)]),
      );
      report.clientLeaks = await scanBuilt(root, secrets);
      if (report.clientLeaks.length)
        report.errors.push(
          "A server-only secret value appears in the build output; remove it from client code before deploying.",
        );
    }
  }
  return report;
}

export function summarizeCheck(report: EnvReport) {
  const counts = {
    declared: report.declared.length,
    recipients: report.recipients,
    changed: report.changed.length,
    added: report.added.length,
    removed: report.removed.length,
    missing: report.missing.length,
    undeclared: report.undeclared.length,
    clientLeaks: report.clientLeaks.length,
    errors: report.errors.length,
    warnings: report.warnings.length,
  };
  return {
    ok: report.errors.length === 0,
    sealed: report.sealed,
    identity: report.identity,
    tracked: report.tracked,
    recipientsChanged: report.recipientsChanged,
    counts,
    missing: report.missing,
    undeclared: report.undeclared,
    changed: report.changed,
    added: report.added,
    removed: report.removed,
    clientLeaks: report.clientLeaks,
    errors: report.errors,
    warnings: report.warnings,
  };
}

const usage = `Usage: node scripts/env.mjs <command>

  seal [--dry-run] [--allow-public]  Encrypt .env to .env.age (commit the result)
  unseal [--force] [--dry-run]  Decrypt .env.age to .env
  check [--built]      Verify keys, recipients, drift and build output
  show                 List key names only
  keygen               Create a local age identity
`;

async function main(argv: string[]) {
  const root = process.cwd();
  const [command, ...rest] = argv;
  const flag = (name: string) => rest.includes(`--${name}`);
  if (!command || command === "help" || flag("help")) {
    process.stdout.write(usage);
    return;
  }
  if (command === "seal") {
    process.stdout.write(
      `${JSON.stringify({ ok: true, ...(await sealEnv({ root, dryRun: flag("dry-run"), allowPublic: flag("allow-public") })) })}\n`,
    );
    return;
  }
  if (command === "unseal") {
    const result = await unsealEnv({ root, force: flag("force"), dryRun: flag("dry-run") });
    process.stdout.write(`${JSON.stringify({ ok: true, ...result })}\n`);
    return;
  }
  if (command === "check") {
    const report = summarizeCheck(await checkEnv({ root, built: flag("built") }));
    process.stdout.write(`${JSON.stringify(report)}\n`);
    if (!report.ok) process.exitCode = 1;
    return;
  }
  if (command === "show") {
    const values = parseEnv((await readText(projectPaths(root).plain)) ?? "");
    const meta = await readMeta(root);
    const names = new Set([...values.keys(), ...(meta?.keys ?? [])]);
    process.stdout.write(
      `${JSON.stringify([...names].map((name) => ({ name, scope: isPublicName(name) ? "public" : "server" })))}\n`,
    );
    return;
  }
  if (command === "keygen") {
    const result = await generateIdentityFile({ path: identityPath() });
    process.stdout.write(
      `${JSON.stringify({ ok: true, recipient: result.recipient, path: result.path })}\n`,
    );
    return;
  }
  throw new EnvError("UNKNOWN_COMMAND", "Unknown env command. Run: node scripts/env.mjs help");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(
      `${JSON.stringify({ ok: false, code: error.code ?? "ENV_ERROR", message: error.message })}\n`,
    );
    process.exitCode = 1;
  });
}
