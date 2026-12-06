/**
 * CLI policy around the standalone environment encryption module.
 * Accept secret values through stdin or hidden prompts, never argv or reports.
 */
import { chmod, lstat, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, removeSecret } from "./project.mjs";
import { readJson } from "./files.mjs";
import { run } from "./process.mjs";
import { StackError, requireValue } from "./errors.mjs";
import type { PackageJson, SetupJournal } from "./contracts.mjs";

export interface EnvOptions {
  directory?: string;
  dryRun?: boolean;
  allowPublic?: boolean;
  recipients?: string[];
}
import {
  EnvError,
  checkEnv,
  generateIdentityFile,
  generateTransientIdentity,
  identityPath,
  identityRecipient,
  isPublicName,
  isValidName,
  isServerName,
  parseEnv,
  readEnvFile,
  readIdentity,
  readMeta,
  readRecipients,
  removeEnvLine,
  sealEnv,
  sealedEnvExists,
  setEnvLine,
  summarizeCheck,
  unsealEnv,
} from "./envfile.mjs";

const ENV_MODULE = fileURLToPath(new URL("./envfile.mjs", import.meta.url));
const RECIPIENT = /^age1[0-9a-z]+$/;

const EXAMPLE = `# cf-stack environment.
# 1. Add public or server values below in .env (not this file).
# 2. Run \`npm run env:seal\` and commit .env.age.
#
# VITE_* values are public build-time values embedded in browser code.
# VITE_PUBLIC_EXAMPLE=
#
# Other uppercase names are server-only and read as c.env.NAME.
# Declare each one first with \`cf-stack add secret NAME\`.
# API_KEY=
`;

const RECIPIENTS_HEADER = `# age recipients for .env.age. Public keys are safe to commit.
# Add a teammate's key, then run \`npm run env:seal\` so they can decrypt.
`;

const ENV_SCRIPTS = {
  "env:seal": "node scripts/env.mjs seal",
  "env:unseal": "node scripts/env.mjs unseal",
  "env:check": "node scripts/env.mjs check",
  "env:show": "node scripts/env.mjs show",
};

const GITIGNORE_BLOCK = `# Plaintext env and generated client overrides stay local.
.env
.env.*
!.env.example
!.env.recipients
!.env.age
!.env.age.meta.json
`;

function envFailure(error: unknown) {
  if (!(error instanceof EnvError)) return error;
  const exitCode = ["ENV_TRACKED", "KEY_EXISTS", "ENV_EXISTS"].includes(error.code)
    ? 3
    : ["NO_ENV_FILE", "NO_SEALED_ENV", "NO_IDENTITY", "DECRYPT_FAILED", "NO_RECIPIENTS"].includes(
          error.code,
        )
      ? 4
      : 2;
  return new StackError(error.code, error.message, { exitCode, guide: "environment" });
}

async function exists(path: string) {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink())
      throw new StackError("UNSAFE_PATH", `Refusing symlink: ${path}`, { exitCode: 6 });
    return info.isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function ensureEnvModule(directory: string) {
  const path = join(directory, "scripts/env.mjs");
  if (await exists(path)) return false;
  const content = await readFile(ENV_MODULE);
  await writeFile(path, content, { flag: "wx", mode: 0o644 });
  return true;
}

async function ensureExample(directory: string) {
  const path = join(directory, ".env.example");
  if (await exists(path)) return false;
  await writeFile(path, EXAMPLE, { flag: "wx" });
  return true;
}

async function ensureScripts(directory: string) {
  const path = join(directory, "package.json");
  const pkg = JSON.parse(await readFile(path, "utf8")) as PackageJson;
  pkg.scripts ??= {};
  let changed = false;
  for (const [name, command] of Object.entries(ENV_SCRIPTS)) {
    if (!Object.hasOwn(pkg.scripts, name)) {
      pkg.scripts[name] = command;
      changed = true;
    }
  }
  pkg.devDependencies ??= {};
  if (!Object.hasOwn(pkg.devDependencies, "age-encryption")) {
    pkg.devDependencies["age-encryption"] = "^0.3.1";
    changed = true;
  }
  if (changed) await writeFile(path, `${JSON.stringify(pkg, null, 2)}\n`);
  return changed;
}

async function ensureGitignore(directory: string) {
  const path = join(directory, ".gitignore");
  const current = await readFile(path, "utf8").catch(() => "");
  const lines = current.replace(/\r\n?/g, "\n").split("\n");
  const missing = GITIGNORE_BLOCK.split("\n").filter((line) => line && !lines.includes(line));
  if (!missing.length) return false;
  await writeFile(
    path,
    `${current}${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`,
  );
  return true;
}

async function updateRecipients(
  directory: string,
  entries: (string | undefined)[],
  dryRun: boolean,
) {
  const path = join(directory, ".env.recipients");
  const current = await readFile(path, "utf8").catch(() => undefined);
  const existing = readRecipients(current);
  const added = entries.filter((entry): entry is string =>
    Boolean(entry && !existing.includes(entry)),
  );
  for (const entry of added) {
    if (!RECIPIENT.test(entry))
      throw new StackError("INVALID_RECIPIENT", `Not an age public key: ${entry.slice(0, 12)}…`, {
        exitCode: 2,
        guide: "environment",
      });
  }
  if (!added.length && current !== undefined)
    return { path, recipients: existing, added, changed: false };
  const body = `${current ?? RECIPIENTS_HEADER}${current && !current.endsWith("\n") ? "\n" : ""}${added.join("\n")}${added.length ? "\n" : ""}`;
  if (!dryRun) await writeFile(path, body);
  return { path, recipients: [...existing, ...added], added, changed: true };
}

export async function initEnv(options: EnvOptions = {}) {
  try {
    return await initEnvUnsafe(options);
  } catch (error) {
    throw envFailure(error);
  }
}

async function initEnvUnsafe({
  directory = process.cwd(),
  recipients: extra = [],
  allowPublic = false,
  dryRun = false,
}: EnvOptions) {
  const root = resolve(directory);
  const manifest = await loadProject(root);
  if (manifest.project.visibility === "public" && !allowPublic) {
    throw new StackError(
      "PUBLIC_REPOSITORY",
      "Refusing to prepare encrypted environment files in a public repository. Review the exposure, then pass --allow-public explicitly.",
      { exitCode: 6, guide: "environment" },
    );
  }
  const filesChanged = [];
  const identities = await readIdentity();
  let recipient;
  let identityCreated = false;
  if (identities.length) {
    recipient = await identityRecipient(identities[0]);
  } else if (dryRun) {
    identityCreated = true;
  } else {
    const generated = await generateIdentityFile();
    recipient = generated.recipient;
    identityCreated = true;
  }
  if (!dryRun) {
    if (await ensureEnvModule(root)) filesChanged.push("scripts/env.mjs");
    if (await ensureExample(root)) filesChanged.push(".env.example");
    if (await ensureScripts(root)) filesChanged.push("package.json");
    if (await ensureGitignore(root)) filesChanged.push(".gitignore");
  } else {
    if (!(await exists(join(root, "scripts/env.mjs")))) filesChanged.push("scripts/env.mjs");
    if (!(await exists(join(root, ".env.example")))) filesChanged.push(".env.example");
  }
  const updated = await updateRecipients(root, [recipient, ...extra], dryRun);
  if (updated.changed) filesChanged.push(".env.recipients");
  return {
    directory: root,
    project: manifest.project.name,
    visibility: manifest.project.visibility,
    dryRun,
    identityCreated,
    identityPath: identityPath(),
    recipient,
    recipients: updated.recipients,
    filesChanged,
    remoteChanges: false,
  };
}

export async function keygen({ directory = process.cwd(), dryRun = false } = {}) {
  try {
    if (dryRun) {
      const path = identityPath();
      return {
        directory: resolve(directory),
        identityPath: path,
        exists: await exists(path),
        dryRun: true,
        remoteChanges: false,
      };
    }
    const result = await generateIdentityFile();
    return {
      directory: resolve(directory),
      identityPath: result.path,
      recipient: result.recipient,
      dryRun: false,
      remoteChanges: false,
    };
  } catch (error) {
    throw envFailure(error);
  }
}

export async function sealProject({
  directory = process.cwd(),
  dryRun = false,
  allowPublic = false,
}) {
  try {
    return {
      directory: resolve(directory),
      ...(await sealEnv({ root: directory, dryRun, allowPublic })),
    };
  } catch (error) {
    throw envFailure(error);
  }
}

export async function unsealProject({ directory = process.cwd(), force = false, dryRun = false }) {
  try {
    return {
      directory: resolve(directory),
      ...(await unsealEnv({ root: directory, force, dryRun })),
    };
  } catch (error) {
    throw envFailure(error);
  }
}

export async function checkProject({ directory = process.cwd(), built = false }) {
  try {
    const report = summarizeCheck(await checkEnv({ root: directory, built }));
    return { directory: resolve(directory), ...report };
  } catch (error) {
    throw envFailure(error);
  }
}

export async function showProject({ directory = process.cwd() }) {
  const root = resolve(directory);
  const manifest = await loadProject(root);
  const declared = new Set(manifest.secrets ?? []);
  const meta = await readMeta(root);
  const sealedKeys = new Set(meta?.keys ?? []);
  const values = parseEnv((await readEnvFile(root)) ?? "");
  const names = new Set([...declared, ...sealedKeys, ...values.keys()]);
  return {
    directory: root,
    keys: [...names].sort().map((name) => ({
      name,
      scope: isPublicName(name) ? "public" : "server",
      declared: declared.has(name),
      present: values.has(name),
      sealed: sealedKeys.has(name),
    })),
    remoteChanges: false,
  };
}

export async function setValue({
  directory = process.cwd(),
  name,
  value,
  dryRun = false,
}: EnvOptions & { name: string; value: string }) {
  const root = resolve(directory);
  const manifest = await loadProject(root);
  requireValue(
    isValidName(name),
    "Environment names use letters, digits and underscores, and cannot start with a digit.",
  );
  if (isServerName(name) && !(manifest.secrets ?? []).includes(name)) {
    throw new StackError(
      "SECRET_NOT_DECLARED",
      `${name} is server-only but not declared. Run: cf-stack add secret ${name}`,
      { exitCode: 2, guide: "environment" },
    );
  }
  if (!isPublicName(name) && !isServerName(name)) {
    throw new StackError(
      "INVALID_ENV_NAME",
      "Use VITE_* for public values or an uppercase server name such as API_KEY.",
      { exitCode: 2, guide: "environment" },
    );
  }
  const current = (await readEnvFile(root)) ?? "";
  parseEnv(current); // Reject duplicates instead of silently keeping the first value.
  const text = setEnvLine(current, name, value);
  const examplePath = join(root, ".env.example");
  const example = await readFile(examplePath, "utf8").catch(() => EXAMPLE);
  const exampleText = setEnvLine(example, name, "");
  if (!dryRun) {
    if (!(await exists(join(root, ".env"))))
      await writeFile(join(root, ".env"), "", { mode: 0o600 });
    await writeFile(join(root, ".env"), text, { mode: 0o600 });
    await chmod(join(root, ".env"), 0o600);
    if (exampleText !== example) await writeFile(examplePath, exampleText);
  }
  return {
    directory: root,
    name,
    scope: isPublicName(name) ? "public" : "server",
    dryRun,
    updated: true,
    exampleUpdated: exampleText !== example,
    remoteChanges: false,
  };
}

export async function unsetValue({
  directory = process.cwd(),
  name,
  dryRun = false,
}: EnvOptions & { name: string }) {
  const root = resolve(directory);
  const manifest = await loadProject(root);
  const current = (await readEnvFile(root)) ?? "";
  const removed = parseEnv(current).has(name);
  const declaredRemoved = (manifest.secrets ?? []).includes(name);
  if (!dryRun) {
    if (removed) await writeFile(join(root, ".env"), removeEnvLine(current, name), { mode: 0o600 });
    const examplePath = join(root, ".env.example");
    const example = await readFile(examplePath, "utf8").catch(() => undefined);
    if (example !== undefined) {
      await writeFile(examplePath, removeEnvLine(example, name));
    }
    if (declaredRemoved) await removeSecret({ directory: root, name });
  }
  return { directory: root, name, removed, declaredRemoved, dryRun, remoteChanges: false };
}

async function ensureSealedDeploySupport(root: string) {
  const script = await readFile(join(root, "scripts/deploy.mjs"), "utf8").catch(() => "");
  if (!script.includes("sealedEnvExists")) {
    throw new StackError(
      "ENV_UPGRADE_REQUIRED",
      "This project's scripts/deploy.mjs predates the sealed environment workflow. Update the generated deployment scripts from the current template before adding a CI key.",
      { exitCode: 4, guide: "environment" },
    );
  }
}

export async function ciKey({
  directory = process.cwd(),
  repo,
  yes = false,
  allowPublic = false,
  dryRun = false,
}: EnvOptions & { repo?: string; yes?: boolean }) {
  const root = resolve(directory);
  const manifest = await loadProject(root);
  if (manifest.project.visibility === "public" && !allowPublic) {
    throw new StackError(
      "PUBLIC_REPOSITORY",
      "Refusing to add a CI key to a public repository. Review the exposure, then pass --allow-public explicitly.",
      { exitCode: 6, guide: "environment" },
    );
  }
  if (!(await sealedEnvExists(root))) {
    throw new StackError(
      "NO_SEALED_ENV",
      "Create and seal the environment first: npm run env:seal",
      { exitCode: 4, guide: "environment" },
    );
  }
  await ensureSealedDeploySupport(root);
  const saved = await readJson<SetupJournal>(join(root, ".cf-stack/setup.json"));
  const target = repo ?? saved?.repo;
  if (!target) {
    throw new StackError(
      "REPOSITORY_REQUIRED",
      "No setup journal repository found. Run cf-stack setup first, or pass --repo owner/name.",
      { exitCode: 4, guide: "setup" },
    );
  }
  requireValue(
    /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(target),
    "--repo must be owner/name",
  );
  if (dryRun)
    return {
      directory: root,
      repo: target,
      secret: "AGE_KEY",
      dryRun: true,
      remoteChanges: false,
      resealRequired: true,
    };
  if (!yes)
    throw new StackError(
      "CONFIRMATION_REQUIRED",
      "This writes the AGE_KEY production secret on GitHub. Review the target, then pass --yes.",
      { exitCode: 6, guide: "environment" },
    );
  const environment = await run("gh", ["api", `repos/${target}/environments/production`], {
    cwd: root,
    allowFailure: true,
  });
  if (environment.code !== 0) {
    if (/\b404\b/.test(environment.stderr)) {
      throw new StackError(
        "ENVIRONMENT_MISSING",
        "GitHub production environment was not found. Run cf-stack setup before adding a CI key.",
        { exitCode: 4, guide: "setup" },
      );
    }
    throw new StackError(
      "GITHUB_ACCESS_FAILED",
      "Cannot inspect the GitHub production environment. Check gh authentication and repository access. The key was not stored locally.",
      { exitCode: 4, retryable: true, guide: "setup" },
    );
  }
  const transient = await generateTransientIdentity();
  const result = await run(
    "gh",
    ["secret", "set", "AGE_KEY", "--repo", target, "--env", "production"],
    { cwd: root, input: transient.identity, allowFailure: true },
  );
  if (result.code !== 0) {
    throw new StackError(
      "GITHUB_SECRET_UPLOAD_FAILED",
      "GitHub could not store AGE_KEY. Check gh authentication and production environment access. The key was not stored locally.",
      {
        exitCode: 5,
        retryable: true,
        details: { tool: "gh", exitCode: result.code },
        guide: "environment",
      },
    );
  }
  const recipients = await updateRecipients(root, [transient.recipient], false);
  return {
    directory: root,
    repo: target,
    secret: "AGE_KEY",
    recipient: transient.recipient,
    recipients: recipients.recipients,
    resealRequired: true,
    remoteChanges: true,
  };
}
