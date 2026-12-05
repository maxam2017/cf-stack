import { parseArgs } from "node:util";
import { resolve, join } from "node:path";
import { createProject, addResource, loadProject } from "./project.mjs";
import { readJson } from "./files.mjs";
import { run } from "./process.mjs";
import { StackError, requireValue, DOCS, VERSION } from "./errors.mjs";
import { bindingIssue, suggestBinding, TEMPLATES } from "./manifest.mjs";
import { templateCatalog } from "./templates.mjs";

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
  name: { type: "string" },
  account: { type: "string" },
  repo: { type: "string" },
  install: { type: "boolean" },
  setup: { type: "boolean" },
  deploy: { type: "boolean" },
};

const commands = {
  create: "Create a Worker, Hono backend, React frontend or fullstack project. Interactive mode offers setup afterwards.",
  setup: "Provision Cloudflare/GitHub setup. Requires --yes; --deploy additionally permits initial commit/push.",
  add: "Add kv, d1, r2, or cron to local files only.",
  status: "Read local setup progress without accessing cloud accounts.",
  doctor: "Check local prerequisites without reading credentials or accessing cloud accounts.",
};
const help = `cf-stack — Terraform + Cloudflare Workers + GitHub Actions

cf-stack create [name] [--directory path] [--visibility private|public]
                [--template worker|backend|frontend|fullstack]
                [--resource kv:CACHE --resource d1:DB --resource r2:FILES]
                [--schedule "*/5 * * * *"] [--install] [--setup --account id --repo owner/name]
cf-stack setup  [--directory path] --account id --repo owner/name [--yes] [--deploy]
cf-stack add    kv|d1|r2 --binding NAME [--name resource-name] [--directory path]
cf-stack add    cron --schedule "*/5 * * * *" [--directory path]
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

Documentation: ${DOCS}/cli.html
`;

export async function main(args, io = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch {
    throw new StackError("INVALID_ARGUMENTS", "Unknown option or invalid option value. Run cf-stack --help.", { exitCode: 2, guide: "cli" });
  }
  const { values, positionals } = parsed;
  const command = positionals[0] ?? "create";
  const emit = (data, nextActions = []) => {
    const result = { schemaVersion: 1, ok: true, command, data, nextActions };
    if (io.onResult) { io.onResult(result); return; }
    process.stdout.write(values.json ? `${JSON.stringify(result)}\n` : `${JSON.stringify(data, null, 2)}\n${nextActions.length ? "\nNext:\n" + nextActions.map((action) => `  ${action}`).join("\n") + "\n" : ""}`);
  };
  if (values.version) {
    if (values.json) emit({ version: VERSION }); else process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (values.help) {
    if (values.json) emit({ commands, options, templates: TEMPLATES, documentation: `${DOCS}/cli.html` });
    else process.stdout.write(help);
    return;
  }
  requireValue(Object.hasOwn(commands, command), `Unknown command: ${command}. Run cf-stack --help.`);
  const allowed = {
    create: ["visibility", "template", "resource", "schedule", "install", "setup", "deploy", "account", "repo"],
    setup: ["account", "repo", "deploy"],
    add: ["binding", "name", "schedule"],
    status: [],
    doctor: [],
  };
  const common = ["help", "version", "json", "non-interactive", "dry-run", "yes", "directory"];
  for (const key of Object.keys(values)) requireValue(common.includes(key) || allowed[command].includes(key), `--${key} is not supported by ${command}`);
  const interactive = Boolean((io.isTTY ?? (process.stdin.isTTY && process.stdout.isTTY)) && !values["non-interactive"] && !values.json);
  let prompts;
  if (interactive) prompts = io.prompts ?? await import("@clack/prompts");
  const ask = async (kind, config) => {
    const value = await prompts[kind](config);
    if (prompts.isCancel(value)) throw new StackError("CANCELLED", "Operation cancelled.", { exitCode: 2 });
    return value;
  };
  const dryRun = Boolean(values["dry-run"]);
  const directory = resolve(values.directory ?? process.cwd());
  if (command === "status") {
    requireValue(positionals.length === 1, "status takes no positional arguments");
    await loadProject(directory);
    const journal = await readJson(join(directory, ".cf-stack/setup.json"));
    const lock = await readJson(join(directory, ".cf-stack/project.lock"));
    emit({
      directory, initialized: Boolean(journal),
      completedSteps: Object.keys(journal?.steps ?? {}),
      targets: journal ? { account: journal.account, repo: journal.repo, bucket: journal.bucket } : null,
      deployment: journal?.deployment ?? null,
      productionLease: journal?.productionLease ?? null,
      running: Boolean(lock),
    }, journal ? ["cf-stack setup --dry-run --json"] : ["cf-stack setup --account <id> --repo <owner/name> --dry-run --json"]);
    return;
  }
  if (command === "doctor") {
    requireValue(positionals.length === 1, "doctor takes no positional arguments");
    const tools = {};
    for (const [name, binary, flags] of [
      ["git", "git", ["--version"]], ["gh", "gh", ["--version"]],
      ["terraform", "terraform", ["version", "-json"]],
      ["cf", join(directory, "node_modules/.bin/cf"), ["--version"]],
    ]) {
      try {
        const result = await run(binary, flags, { cwd: directory, allowFailure: true });
        tools[name] = { available: result.code === 0, version: result.code === 0 ? result.stdout.trim().split("\n")[0] : undefined };
      } catch { tools[name] = { available: false }; }
    }
    emit({ tools, authenticated: "not-checked", remoteChanges: false });
    return;
  }
  if (command === "add") {
    requireValue(positionals.length === 2, "Usage: cf-stack add kv|d1|r2|cron");
    const type = positionals[1];
    requireValue(["kv", "d1", "r2", "cron"].includes(type), "Resource type must be kv, d1, r2, or cron");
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
          validate: (value) => bindingIssue(value, { type, resources, template: project.template, allowExisting: true, name: values.name }),
        });
      }
      else if (type === "cron") schedule ??= await ask("text", { message: "Cron schedule?", placeholder: "*/5 * * * *" });
    }
    if (type !== "cron") requireValue(!values.schedule, "--schedule is only valid for add cron");
    if (type === "cron") requireValue(!values.binding && !values.name, "add cron does not accept --binding or --name");
    emit(await addResource({ directory, type, binding, name: values.name, cron: schedule, dryRun }),
      ["Review git diff", "npm run check", "If service permissions changed: cf-stack setup --dry-run", "Commit and push main when authorized"]);
    return;
  }
  let projectDirectory = directory;
  let created;
  if (command === "create") {
    requireValue(positionals.length <= 2, "create accepts one project name");
    requireValue(!values.deploy || values.setup, "--deploy requires --setup during create");
    let name = positionals[1];
    let visibility = values.visibility;
    let template = values.template;
    requireValue(template === undefined || TEMPLATES.includes(template), `--template must be ${TEMPLATES.join(", ")}`);
    let resources = values.resource;
    let crons = values.schedule ?? [];
    if (interactive) {
      name ??= await ask("text", { message: "Project name?", placeholder: "my-service" });
      template ??= await ask("select", {
        message: "Project template?", initialValue: "worker",
        options: TEMPLATES.map((id) => ({ value: id, label: templateCatalog[id].label, hint: templateCatalog[id].stack })),
      });
      visibility ??= await ask("select", { message: "GitHub repository visibility?", initialValue: "private", options: [
        { value: "private", label: "Private", hint: "repository and environment secrets stay private" },
        { value: "public", label: "Public", hint: "repository contents are public" },
      ] });
      if (!resources) {
        const selected = await ask("multiselect", { message: "Which resources do you need?", required: false, options: [
          { value: "kv", label: "KV" }, { value: "d1", label: "D1" }, { value: "r2", label: "R2 (application data)" },
          { value: "cron", label: "Cron" },
        ] });
        resources = [];
        const chosen = {};
        for (const type of selected) {
          if (type === "cron") crons = [...crons, await ask("text", { message: "Cron schedule?", placeholder: "*/5 * * * *" })];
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
      requireValue(values.account && values.repo, "--setup requires --account and --repo in non-interactive mode");
      requireValue(dryRun || values.yes, "--setup requires --yes after remote scope approval");
    }
    created = await createProject({ name, directory: values.directory, visibility, template, resources: resources ?? [], crons, dryRun });
    projectDirectory = created.directory;
    if (dryRun) {
      emit({
        ...created,
        ...(values.setup ? { subsequentSetup: { account: values.account, repo: values.repo, deploy: Boolean(values.deploy), approvalRequired: true } } : {}),
        installRequested: Boolean(values.install),
      }, ["Run without --dry-run to create local files"]);
      return;
    }
    if (values.install || (interactive && await ask("confirm", { message: "Install project dependencies?", initialValue: true }))) {
      process.stderr.write("Installing project dependencies…\n");
      await run("npm", ["install"], { cwd: projectDirectory, timeout: 300_000 });
    }
    const continueSetup = values.setup || (interactive && await ask("confirm", { message: "Set up Cloudflare/GitHub and perform the first deployment now?", initialValue: false }));
    if (!continueSetup) {
      emit(created, [`cd ${JSON.stringify(projectDirectory)}`, "npm install", "npm run dev", "cf-stack setup"]);
      return;
    }
  }
  requireValue(command !== "setup" || positionals.length === 1, "setup takes no positional arguments");
  const saved = await readJson(join(projectDirectory, ".cf-stack/setup.json"));
  let account = values.account ?? saved?.account;
  let repo = values.repo ?? saved?.repo;
  let deploy = values.deploy ?? (command === "create" && interactive);
  if (interactive) {
    account ??= await ask("text", { message: "Cloudflare account ID?" });
    repo ??= await ask("text", { message: "Personal GitHub owner/repository?" });
    if (command === "setup" && values.deploy === undefined) deploy = await ask("confirm", { message: "Also create/push the initial commit and wait for deployment?", initialValue: false });
  }
  const { setupProject, setupPlan } = await import("./setup.mjs");
  const plan = await setupPlan({ directory: projectDirectory, account, repo, deploy });
  let yes = values.yes;
  if (!dryRun && !yes && interactive) {
    process.stderr.write(`${JSON.stringify(plan, null, 2)}\n`);
    yes = await ask("confirm", { message: "Approve these remote operations and potential usage charges?", initialValue: false });
  }
  const data = await setupProject({ directory: projectDirectory, account, repo, deploy, dryRun, yes }, {
    progress: (step) => process.stderr.write(`setup: ${step}\n`),
  });
  emit(created ? { created, setup: data } : data, deploy ? [] : ["Review/commit your project, then push main to deploy", "Or explicitly authorize: cf-stack setup --deploy --yes"]);
}
