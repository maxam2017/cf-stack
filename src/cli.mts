/**
 * CLI presentation and command routing. Keep machine-readable results on stdout;
 * prompts and progress belong on stderr so agents can parse JSON reliably.
 */
import { parseArgs } from "node:util";
import { resolve, join } from "node:path";
import { createProject, addResource, addSecret, loadProject } from "./project.mjs";
import { readJson } from "./files.mjs";
import { run } from "./process.mjs";
import { StackError, requireValue, DOCS, VERSION } from "./errors.mjs";
import { bindingIssue, suggestBinding, TEMPLATES } from "./manifest.mjs";
import { templateCatalog } from "./templates.mjs";
import type { ParseArgsOptionsConfig } from "node:util";
import type { SetupJournal } from "./contracts.mjs";

export interface SuccessResult {
  schemaVersion: 1;
  ok: true;
  command: string;
  data: unknown;
  nextActions: string[];
}
type PromptAnswers = {
  text: string;
  password: string;
  confirm: boolean;
  select: string;
  multiselect: string[];
};
interface PromptConfig {
  message: string;
  placeholder?: string;
  initialValue?: string | boolean;
  required?: boolean;
  options?: { value: string; label: string; hint?: string }[];
  validate?: (value: string) => string | undefined;
}
type PromptAdapter = {
  [K in keyof PromptAnswers]: (config: PromptConfig) => Promise<PromptAnswers[K] | symbol>;
} & { isCancel: (value: unknown) => value is symbol };
export interface CLIIO {
  isTTY?: boolean;
  prompts?: PromptAdapter;
  onResult?: (result: SuccessResult) => void;
}

export const options = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  json: { type: "boolean" },
  "non-interactive": { type: "boolean" },
  "dry-run": { type: "boolean" },
  yes: { type: "boolean", short: "y" },
  directory: { type: "string", short: "d" },
  visibility: { type: "string" },
  template: { type: "string" },
  resource: { type: "string", multiple: true },
  schedule: { type: "string", multiple: true },
  binding: { type: "string" },
  "class-name": { type: "string" },
  name: { type: "string" },
  account: { type: "string" },
  repo: { type: "string" },
  recipient: { type: "string", multiple: true },
  stdin: { type: "boolean" },
  force: { type: "boolean" },
  "allow-public": { type: "boolean" },
  built: { type: "boolean" },
  install: { type: "boolean" },
  setup: { type: "boolean" },
  staging: { type: "boolean" },
  deploy: { type: "boolean" },
} as const satisfies ParseArgsOptionsConfig;

interface CommandSpec {
  description: string;
  /** Flags this command accepts in addition to the common set. */
  flags?: readonly string[];
  /** Subcommands that own extra flags and their positional arity. */
  subcommands?: Record<string, { arity: number; flags: readonly string[] }>;
}

/**
 * Single source for the command surface: help descriptions, accepted flags and
 * positional arity. Add a command or flag here, not in several parallel tables.
 */
export const COMMANDS = {
  create: {
    description:
      "Create a Worker (Hono) or React Router web app project. Interactive mode offers setup afterwards.",
    flags: [
      "visibility",
      "template",
      "resource",
      "schedule",
      "install",
      "setup",
      "deploy",
      "account",
      "repo",
    ],
  },
  setup: {
    description:
      "Provision Cloudflare/GitHub setup. Requires --yes; --deploy additionally permits initial commit/push.",
    flags: ["account", "repo", "deploy", "staging"],
  },
  add: {
    description: "Add kv, d1, r2, do, cron, or secret to local files only.",
    flags: ["binding", "class-name", "name", "schedule"],
  },
  env: {
    description:
      "Manage .env, age encryption, environment checks and the CI key. Never prints values.",
    subcommands: {
      init: { arity: 2, flags: ["recipient", "allow-public"] },
      keygen: { arity: 2, flags: [] },
      seal: { arity: 2, flags: ["allow-public"] },
      unseal: { arity: 2, flags: ["force"] },
      check: { arity: 2, flags: ["built"] },
      show: { arity: 2, flags: [] },
      set: { arity: 3, flags: ["stdin"] },
      unset: { arity: 3, flags: [] },
      "ci-key": { arity: 2, flags: ["repo", "allow-public"] },
    },
  },
  status: {
    description: "Read local setup progress without accessing cloud accounts.",
    flags: [],
  },
  doctor: {
    description:
      "Check local prerequisites without reading credentials or accessing cloud accounts.",
    flags: [],
  },
} satisfies Record<string, CommandSpec>;

type CommandName = keyof typeof COMMANDS;

/** Flags a command accepts, beyond the common set. */
function commandFlags(spec: CommandSpec): readonly string[] {
  return spec.flags ?? Object.values(spec.subcommands ?? {}).flatMap((sub) => sub.flags);
}

const COMMON_FLAGS = ["help", "version", "json", "non-interactive", "dry-run", "yes", "directory"];
const commands = Object.fromEntries(
  Object.entries(COMMANDS).map(([name, spec]) => [name, spec.description]),
);
const help = `cf-stack — Terraform + Cloudflare Workers + GitHub Actions

cf-stack create [name] [--directory path] [--visibility private|public]
                [--template worker|web-app]
                [--resource kv:CACHE --resource d1:DB --resource r2:FILES --resource do:COUNTERS]
                [--schedule "*/5 * * * *"] [--install] [--setup --account id --repo owner/name]
cf-stack setup  [--directory path] --account id --repo owner/name [--yes] [--deploy]
cf-stack setup  --staging --account id [--yes] [--dry-run]
cf-stack add    kv|d1|r2 --binding NAME [--name resource-name] [--directory path]
cf-stack add    do --binding NAME [--class-name ClassName] [--directory path]
cf-stack add    cron --schedule "*/5 * * * *" [--directory path]
cf-stack add    secret NAME [--directory path]
cf-stack env    init [--recipient age1...] [--allow-public] [--directory path]
cf-stack env    keygen [--dry-run] [--directory path]
cf-stack env    set NAME [--stdin] [--directory path]
cf-stack env    unset NAME [--directory path]
cf-stack env    seal [--dry-run] [--allow-public] [--directory path]
cf-stack env    unseal [--force] [--dry-run] [--directory path]
cf-stack env    check [--built] [--directory path]
cf-stack env    show [--directory path]
cf-stack env    ci-key [--repo owner/name] [--allow-public] --yes [--directory path]
cf-stack status [--directory path]
cf-stack doctor [--directory path]

Every command supports --non-interactive --json and --dry-run.
--json disables prompts. Missing inputs fail instead of guessing or hanging.
create/add never deploy unless create explicitly opts into --setup --deploy.
setup --dry-run is offline; it previews targets without checking authentication.
--yes approves the documented setup scope, never arbitrary destructive operations.
Existing main branches use a queued production guard; let setup acquire/release it.
Authenticate with npx cf auth login --use-keyring.
If account-token permissions are missing, use CF_STACK_BOOTSTRAP_TOKEN.
Secrets are never accepted as flags or returned in JSON.
Bindings are code names (env.DB). Cloudflare resource names are generated separately.
Environment: .env is local, .env.age is committed ciphertext, .env.recipients is public.

Documentation: ${DOCS}/cli.html
`;

/** Values inferred from the option table, so flag types stay single-source. */
type CLIValues = {
  readonly [K in keyof typeof options]?: (typeof options)[K] extends { readonly multiple: true }
    ? string[]
    : (typeof options)[K] extends { readonly type: "boolean" }
      ? boolean
      : string;
};

/** Everything a command handler needs, assembled once in `main`. */
interface RunContext {
  values: CLIValues;
  positionals: string[];
  command: string;
  directory: string;
  dryRun: boolean;
  interactive: boolean;
  ask: <K extends keyof PromptAnswers>(kind: K, config: PromptConfig) => Promise<PromptAnswers[K]>;
  readStdin: () => Promise<string>;
  emit: (data: unknown, nextActions?: string[]) => void;
}

type CreateResult =
  | { kind: "done" }
  | { kind: "setup"; created: Awaited<ReturnType<typeof createProject>>; directory: string };

export async function main(args: string[], io: CLIIO = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch {
    throw new StackError(
      "INVALID_ARGUMENTS",
      "Unknown option or invalid option value. Run cf-stack --help.",
      { exitCode: 2, guide: "cli" },
    );
  }
  const { values, positionals } = parsed;
  const command = positionals[0] ?? "create";
  const emit = (data: unknown, nextActions: string[] = []) => {
    const result: SuccessResult = { schemaVersion: 1, ok: true, command, data, nextActions };
    if (io.onResult) {
      io.onResult(result);
      return;
    }
    process.stdout.write(
      values.json
        ? `${JSON.stringify(result)}\n`
        : `${JSON.stringify(data, null, 2)}\n${nextActions.length ? "\nNext:\n" + nextActions.map((action) => `  ${action}`).join("\n") + "\n" : ""}`,
    );
  };
  if (values.version) {
    if (values.json) emit({ version: VERSION });
    else process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (values.help) {
    if (values.json)
      emit({ commands, options, templates: TEMPLATES, documentation: `${DOCS}/cli.html` });
    else process.stdout.write(help);
    return;
  }
  requireValue(
    Object.hasOwn(COMMANDS, command),
    `Unknown command: ${command}. Run cf-stack --help.`,
  );
  const spec = COMMANDS[command as CommandName];
  const allowedFlags = [...COMMON_FLAGS, ...commandFlags(spec)];
  for (const key of Object.keys(values))
    requireValue(allowedFlags.includes(key), `--${key} is not supported by ${command}`);
  const interactive = Boolean(
    (io.isTTY ?? (process.stdin.isTTY && process.stdout.isTTY)) &&
    !values["non-interactive"] &&
    !values.json,
  );
  let prompts: PromptAdapter | undefined;
  // Adapt Clack's generic option overloads once; command handlers use concrete
  // answer types and never treat a cancellation symbol as user input.
  if (interactive)
    prompts = io.prompts ?? ((await import("@clack/prompts")) as unknown as PromptAdapter);
  const ask = async <K extends keyof PromptAnswers>(
    kind: K,
    config: PromptConfig,
  ): Promise<PromptAnswers[K]> => {
    requireValue(prompts, "Interactive prompts are unavailable");
    const value = await prompts[kind](config);
    if (prompts.isCancel(value))
      throw new StackError("CANCELLED", "Operation cancelled.", { exitCode: 2 });
    return value as PromptAnswers[K];
  };
  const readStdin = async () => {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks)
      .toString("utf8")
      .replace(/\r?\n$/, "");
  };
  const context: RunContext = {
    values,
    positionals,
    command,
    dryRun: Boolean(values["dry-run"]),
    directory: resolve(values.directory ?? process.cwd()),
    interactive,
    ask,
    readStdin,
    emit,
  };
  if (command === "status") return statusCommand(context);
  if (command === "doctor") return doctorCommand(context);
  if (command === "env") return envCommand(context);
  if (command === "add") return addCommand(context);
  const created = command === "create" ? await createCommand(context) : undefined;
  if (created?.kind === "done") return;
  return setupCommand(context, created);
}

async function statusCommand({ directory, positionals, emit }: RunContext) {
  requireValue(positionals.length === 1, "status takes no positional arguments");
  await loadProject(directory);
  const journal = await readJson<SetupJournal>(join(directory, ".cf-stack/setup.json"));
  const lock = await readJson(join(directory, ".cf-stack/project.lock"));
  emit(
    {
      directory,
      initialized: Boolean(journal),
      completedSteps: Object.keys(journal?.steps ?? {}),
      targets: journal
        ? { account: journal.account, repo: journal.repo, bucket: journal.bucket }
        : null,
      deployment: journal?.deployment ?? null,
      productionLease: journal?.productionLease ?? null,
      running: Boolean(lock),
    },
    journal
      ? ["cf-stack setup --dry-run --json"]
      : ["cf-stack setup --account <id> --repo <owner/name> --dry-run --json"],
  );
}

async function doctorCommand({ directory, positionals, emit }: RunContext) {
  requireValue(positionals.length === 1, "doctor takes no positional arguments");
  const tools: Record<string, { available: boolean; version?: string }> = {};
  const prerequisites: [string, string, string[]][] = [
    ["git", "git", ["--version"]],
    ["gh", "gh", ["--version"]],
    ["terraform", "terraform", ["version", "-json"]],
    ["cf", join(directory, "node_modules/.bin/cf"), ["--version"]],
  ];
  for (const [name, binary, flags] of prerequisites) {
    try {
      const result = await run(binary, flags, { cwd: directory, allowFailure: true });
      tools[name] = {
        available: result.code === 0,
        version: result.code === 0 ? result.stdout.trim().split("\n")[0] : undefined,
      };
    } catch {
      tools[name] = { available: false };
    }
  }
  emit({ tools, authenticated: "not-checked", remoteChanges: false });
}

async function envCommand({
  values,
  positionals,
  directory,
  dryRun,
  interactive,
  ask,
  readStdin,
  emit,
}: RunContext) {
  const sub = positionals[1];
  const subcommands = COMMANDS.env.subcommands;
  requireValue(
    Object.hasOwn(subcommands, sub ?? ""),
    "Usage: cf-stack env init|keygen|seal|unseal|check|show|set|unset|ci-key",
  );
  const arity = subcommands[sub as keyof typeof subcommands].arity;
  requireValue(
    positionals.length === arity,
    `cf-stack env ${sub} accepts ${arity - 2} positional argument(s)`,
  );
  const allowedFlags = [...COMMON_FLAGS, ...subcommands[sub as keyof typeof subcommands].flags];
  for (const key of Object.keys(values))
    requireValue(allowedFlags.includes(key), `--${key} is not supported by env ${sub}`);
  const commandsModule = await import("./env-commands.mjs");
  let data;
  let nextActions: string[] = [];
  if (sub === "init") {
    data = await commandsModule.initEnv({
      directory,
      recipients: values.recipient ?? [],
      allowPublic: Boolean(values["allow-public"]),
      dryRun,
    });
    nextActions = [
      "Add values to .env; never commit it",
      "npm run env:seal",
      "git add .env.age .env.recipients .env.example resources.json",
    ];
  } else if (sub === "keygen") {
    data = await commandsModule.keygen({ directory, dryRun });
    nextActions = data.dryRun
      ? []
      : [
          "Add the recipient to .env.recipients or run cf-stack env init",
          "Back up the identity file in your password manager",
        ];
  } else if (sub === "seal") {
    data = await commandsModule.sealProject({
      directory,
      dryRun,
      allowPublic: Boolean(values["allow-public"]),
    });
    nextActions = [
      "git add .env.age .env.age.meta.json",
      "Commit the sealed environment; never commit .env",
    ];
  } else if (sub === "unseal") {
    data = await commandsModule.unsealProject({
      directory,
      force: Boolean(values.force),
      dryRun,
    });
    nextActions = data.dryRun ? [] : ["npm run dev", "npm run env:check"];
  } else if (sub === "check") {
    data = await commandsModule.checkProject({ directory, built: Boolean(values.built) });
    if (!data.ok)
      throw new StackError(
        "ENV_CHECK_FAILED",
        "Environment check found errors. Values are not included in this report.",
        { exitCode: 1, details: data, guide: "environment" },
      );
    nextActions = data.warnings.length
      ? ["Resolve the warnings, then rerun npm run env:check"]
      : [];
  } else if (sub === "show") {
    data = await commandsModule.showProject({ directory });
  } else if (sub === "set") {
    const name = positionals[2];
    let value;
    if (values.stdin) value = await readStdin();
    else if (interactive)
      value = await ask("password", { message: `Value for ${name} (input hidden):` });
    else
      throw new StackError(
        "MISSING_VALUE",
        "Provide the value on stdin with --stdin; values are never accepted as flags.",
        { exitCode: 2, guide: "environment" },
      );
    data = await commandsModule.setValue({ directory, name, value, dryRun });
    nextActions = ["npm run env:seal", "Commit .env.age, never .env"];
  } else if (sub === "unset") {
    data = await commandsModule.unsetValue({ directory, name: positionals[2], dryRun });
    nextActions = ["npm run env:seal", "If a server secret was removed, update code that reads it"];
  } else {
    let yes = values.yes;
    if (!dryRun && !yes && interactive) {
      yes = await ask("confirm", {
        message: "Store this project's CI age key as the production AGE_KEY secret?",
        initialValue: false,
      });
    }
    data = await commandsModule.ciKey({
      directory,
      repo: values.repo,
      yes: Boolean(yes),
      allowPublic: Boolean(values["allow-public"]),
      dryRun,
    });
    nextActions = [
      "Run npm run env:seal so the CI recipient can decrypt",
      "Commit .env.age and .env.recipients",
    ];
  }
  emit(data, nextActions);
}

async function addCommand({
  values,
  positionals,
  directory,
  interactive,
  ask,
  dryRun,
  emit,
}: RunContext) {
  requireValue(
    positionals.length === 2 || (positionals[1] === "secret" && positionals.length === 3),
    "Usage: cf-stack add kv|d1|r2|do|cron|secret",
  );
  const type = positionals[1];
  requireValue(
    ["kv", "d1", "r2", "do", "cron", "secret"].includes(type),
    "Resource type must be kv, d1, r2, do, cron, or secret",
  );
  if (type === "secret") {
    requireValue(
      !values.binding && !values.name && !values.schedule && !values["class-name"],
      "add secret does not accept resource options",
    );
    const { setEnvLine, readText, writeManagedFile } = await import("./envfile.mjs");
    const example = join(directory, ".env.example");
    const current = await readText(example);
    const data = await addSecret({ directory, name: positionals[2], dryRun });
    if (!dryRun) {
      if (current !== undefined) {
        const updated = setEnvLine(current, positionals[2], "");
        if (updated !== current) await writeManagedFile(example, updated);
      }
    }
    emit(data, [
      `cf-stack env set ${positionals[2]}`,
      "npm run env:seal",
      `Read it as c.env.${positionals[2]}`,
    ]);
    return;
  }
  let binding = values.binding;
  let schedule = values.schedule?.[0];
  requireValue((values.schedule?.length ?? 0) <= 1, "add cron accepts one --schedule");
  if (interactive) {
    if (type !== "cron" && binding === undefined) {
      const { resources, project } = await loadProject(directory);
      const suggestion = suggestBinding(type, resources);
      binding = await ask("text", {
        message: `Worker binding in your code (e.g. env.${suggestion})?`,
        initialValue: suggestion,
        validate: (value) =>
          bindingIssue(value, {
            type,
            resources,
            template: project.template,
            allowExisting: true,
            name: values.name,
          }),
      });
    } else if (type === "cron")
      schedule ??= await ask("text", { message: "Cron schedule?", placeholder: "*/5 * * * *" });
  }
  if (type !== "cron") requireValue(!values.schedule, "--schedule is only valid for add cron");
  if (type !== "do") requireValue(!values["class-name"], "--class-name is only valid for add do");
  if (type === "cron")
    requireValue(
      !values.binding && !values.name && !values["class-name"],
      "add cron does not accept resource options",
    );
  const result = await addResource({
    directory,
    type,
    binding,
    name: values.name,
    className: values["class-name"],
    cron: schedule,
    dryRun,
  });
  emit(result, [
    "Review git diff",
    "npm run check",
    ...(type === "do"
      ? [
          `Export ${result.resource?.type === "do" ? result.resource.className : "the DO class"} from your Worker entrypoint before deploying.`,
        ]
      : []),
    "If service permissions changed: cf-stack setup --dry-run",
    "Commit and push main when authorized",
  ]);
}

async function createCommand({
  values,
  positionals,
  interactive,
  ask,
  dryRun,
  emit,
}: RunContext): Promise<CreateResult> {
  requireValue(positionals.length <= 2, "create accepts one project name");
  requireValue(!values.deploy || values.setup, "--deploy requires --setup during create");
  let name = positionals[1];
  let visibility = values.visibility;
  let template = values.template;
  requireValue(
    template === undefined || TEMPLATES.includes(template),
    `--template must be ${TEMPLATES.join(", ")}`,
  );
  let resources = values.resource;
  let crons = values.schedule ?? [];
  if (interactive) {
    name ??= await ask("text", { message: "Project name?", placeholder: "my-service" });
    template ??= await ask("select", {
      message: "Project template?",
      initialValue: "worker",
      options: TEMPLATES.map((id) => ({
        value: id,
        label: templateCatalog[id].label,
        hint: templateCatalog[id].stack,
      })),
    });
    visibility ??= await ask("select", {
      message: "GitHub repository visibility?",
      initialValue: "private",
      options: [
        {
          value: "private",
          label: "Private",
          hint: "repository and environment secrets stay private",
        },
        { value: "public", label: "Public", hint: "repository contents are public" },
      ],
    });
    if (!resources) {
      const selected = await ask("multiselect", {
        message: "Which resources do you need?",
        required: false,
        options: [
          { value: "kv", label: "KV" },
          { value: "d1", label: "D1" },
          { value: "r2", label: "R2 (application data)" },
          { value: "do", label: "Durable Objects (SQLite)" },
          { value: "cron", label: "Cron" },
        ],
      });
      resources = [];
      const chosen: Record<string, { type: string; name?: string }> = {};
      for (const type of selected) {
        if (type === "cron")
          crons = [
            ...crons,
            await ask("text", { message: "Cron schedule?", placeholder: "*/5 * * * *" }),
          ];
        else {
          const suggestion = suggestBinding(type, chosen);
          const binding = await ask("text", {
            message: `${type.toUpperCase()} binding in your code (e.g. env.${suggestion})?`,
            initialValue: suggestion,
            validate: (value) => bindingIssue(value, { type, resources: chosen, template }),
          });
          chosen[binding] = { type };
          resources.push(`${type}:${binding}`);
        }
      }
    }
  }
  requireValue(name, "Specify a project name or run create in an interactive terminal.");
  visibility ??= "private";
  if (values.setup && !interactive) {
    requireValue(
      values.account && values.repo,
      "--setup requires --account and --repo in non-interactive mode",
    );
    requireValue(dryRun || values.yes, "--setup requires --yes after remote scope approval");
  }
  const created = await createProject({
    name,
    directory: values.directory,
    visibility,
    template,
    resources: resources ?? [],
    crons,
    dryRun,
  });
  const projectDirectory = created.directory;
  if (dryRun) {
    emit(
      {
        ...created,
        ...(values.setup
          ? {
              subsequentSetup: {
                account: values.account,
                repo: values.repo,
                deploy: Boolean(values.deploy),
                approvalRequired: true,
              },
            }
          : {}),
        installRequested: Boolean(values.install),
      },
      ["Run without --dry-run to create local files"],
    );
    return { kind: "done" };
  }
  if (
    values.install ||
    (interactive &&
      (await ask("confirm", { message: "Install project dependencies?", initialValue: true })))
  ) {
    process.stderr.write("Installing project dependencies…\n");
    await run("npm", ["install"], { cwd: projectDirectory, timeout: 300_000 });
  }
  const continueSetup =
    values.setup ||
    (interactive &&
      (await ask("confirm", {
        message: "Set up Cloudflare/GitHub and perform the first deployment now?",
        initialValue: false,
      })));
  if (!continueSetup) {
    emit(created, [
      `cd ${JSON.stringify(projectDirectory)}`,
      "npm install",
      "npm run dev",
      "cf-stack setup",
    ]);
    return { kind: "done" };
  }
  return { kind: "setup", created, directory: projectDirectory };
}

async function setupCommand(
  { values, positionals, command, directory, dryRun, interactive, ask, emit }: RunContext,
  created?: Extract<CreateResult, { kind: "setup" }>,
) {
  const projectDirectory = created?.directory ?? directory;
  requireValue(
    command !== "setup" || positionals.length === 1,
    "setup takes no positional arguments",
  );
  const staging = values.staging === true;
  const saved = await readJson<SetupJournal>(
    join(projectDirectory, staging ? ".cf-stack/staging-setup.json" : ".cf-stack/setup.json"),
  );
  let account = values.account ?? saved?.account;
  let repo = values.repo ?? saved?.repo;
  let deploy = values.deploy ?? (command === "create" && interactive);
  if (interactive) {
    account ??= await ask("text", {
      message: staging ? "Staging Cloudflare account ID?" : "Cloudflare account ID?",
    });
    if (!staging) repo ??= await ask("text", { message: "Personal GitHub owner/repository?" });
    if (!staging && command === "setup" && values.deploy === undefined)
      deploy = await ask("confirm", {
        message: "Also create/push the initial commit and wait for deployment?",
        initialValue: false,
      });
  }
  const { setupProject, setupPlan } = await import("./setup.mjs");
  const plan = await setupPlan({ directory: projectDirectory, account, repo, deploy, staging });
  let yes = values.yes;
  if (!dryRun && !yes && interactive) {
    process.stderr.write(`${JSON.stringify(plan, null, 2)}\n`);
    yes = await ask("confirm", {
      message: "Approve these remote operations and potential usage charges?",
      initialValue: false,
    });
  }
  const data = await setupProject(
    { directory: projectDirectory, account, repo, deploy, staging, dryRun, yes },
    {
      progress: (step) => process.stderr.write(`setup: ${step}\n`),
    },
  );
  emit(
    created ? { created: created.created, setup: data } : data,
    staging
      ? ["From the Deploy staging workflow on main, select the reviewed full commit SHA."]
      : deploy
        ? []
        : [
            "Review/commit your project, then push main to deploy",
            "Or explicitly authorize: cf-stack setup --deploy --yes",
          ],
  );
}
