import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "../dist/process.mjs";
import { COMMANDS, main, options } from "../dist/cli.mjs";

const bin = resolve("bin/cf-stack.js");
const cli = (args, cwd) => run(process.execPath, [bin, ...args], { cwd, allowFailure: true });
test("machine-readable help is valid JSON and has no ANSI/prompt output", async () => {
  const result = await cli(["--help", "--json"]);
  assert.equal(result.code, 0);
  assert.equal(JSON.parse(result.stdout).data.commands.add.includes("local"), true);
  assert.equal(result.stderr, "");
});
test("help descriptions, flags and arity resolve from the one command registry", async () => {
  const help = JSON.parse((await cli(["--help", "--json"])).stdout).data;
  assert.deepEqual(
    help.commands,
    Object.fromEntries(Object.entries(COMMANDS).map(([name, spec]) => [name, spec.description])),
  );
  const human = (await cli(["--help"])).stdout;
  for (const [name, spec] of Object.entries(COMMANDS)) {
    assert.match(human, new RegExp(`cf-stack ${name}\\b`), `human help omits ${name}`);
    const declared = [...(spec.flags ?? [])];
    for (const [sub, detail] of Object.entries(spec.subcommands ?? {})) {
      assert.match(human, new RegExp(`cf-stack env\\s+${sub}\\b`), `human help omits env ${sub}`);
      declared.push(...detail.flags);
    }
    for (const flag of declared)
      assert.ok(Object.hasOwn(options, flag), `${name} declares unknown flag --${flag}`);
  }
});
test("noninteractive missing input fails promptly with structured error", async () => {
  const result = await cli(["create", "--non-interactive", "--json"]);
  assert.equal(result.code, 2);
  assert.equal(JSON.parse(result.stdout).error.code, "INVALID_INPUT");
  assert.equal(result.stderr, "");
});
test("unknown options and inappropriate flags fail rather than being ignored", async () => {
  for (const args of [
    ["create", "demo", "--surprise"],
    ["add", "kv", "--deploy"],
    ["create", "demo", "--deploy"],
    ["setup", "--template", "web-app"],
    ["env", "show", "--force"],
    ["env", "init", "--stdin"],
    ["env", "keygen", "--recipient", "age1probe"],
    ["env", "set", "NAME", "--recipient", "age1probe"],
  ]) {
    const result = await cli([...args, "--non-interactive", "--json"]);
    assert.equal(result.code, 2);
    const error = JSON.parse(result.stdout).error;
    assert.ok(["INVALID_INPUT", "INVALID_ARGUMENTS"].includes(error.code));
    if (args[0] === "env") {
      assert.equal(error.code, "INVALID_INPUT");
      assert.match(error.message, /not supported/);
    }
  }
  const valid = await cli(["env", "unseal", "--force", "--non-interactive", "--json"]);
  assert.notEqual(valid.code, 0);
  assert.doesNotMatch(JSON.parse(valid.stdout).error.message, /not supported/);
});
test("CLI create dry-run and setup dry-run cannot create remote or local resources", async (t) => {
  const dir = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const preview = await cli(
    ["create", "test-worker", "--directory", join(dir, "worker"), "--dry-run", "--json"],
    dir,
  );
  assert.equal(preview.code, 0);
  assert.deepEqual(await readdir(dir), []);
  const created = await cli(
    ["create", "test-worker", "--directory", join(dir, "worker"), "--json"],
    dir,
  );
  assert.equal(created.code, 0);
  const root = JSON.parse(created.stdout).data.directory;
  const result = await cli(
    ["setup", "--account", "a".repeat(32), "--repo", "tester/test-worker", "--dry-run", "--json"],
    root,
  );
  assert.equal(result.code, 0);
  assert.equal(JSON.parse(result.stdout).data.remoteChanges, false);
  assert.equal((await readdir(root)).includes(".cf-stack"), false);
});
test("real remote setup requires explicit approval before checking or modifying cloud accounts", async (t) => {
  const dir = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-approval-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cli(["create", "test-worker", "--directory", join(dir, "worker"), "--json"]);
  const result = await cli(
    [
      "setup",
      "--account",
      "a".repeat(32),
      "--repo",
      "tester/test-worker",
      "--non-interactive",
      "--json",
    ],
    join(dir, "worker"),
  );
  assert.equal(result.code, 6);
  assert.equal(JSON.parse(result.stdout).error.code, "CONFIRMATION_REQUIRED");
  assert.equal((await readdir(join(dir, "worker"))).includes(".cf-stack"), false);
});
test("subprocess failure never includes potentially secret output", async () => {
  await assert.rejects(
    run(process.execPath, ["-e", "console.error('very-secret-value'); process.exit(1)"]),
    (error) =>
      error.code === "COMMAND_FAILED" &&
      !JSON.stringify(error).includes("very-secret-value") &&
      !error.message.includes("very-secret-value"),
  );
});
test("wizard rejects duplicate bindings in place and lets the user finish with unique names", async (t) => {
  const parent = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-wizard-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, "project");
  const answers = {
    KV: ["TEST"],
    D1: ["TEST", "DB"],
    R2: ["TEST", "FILES"],
  };
  const feedback = [];
  let result;
  await main(["create", "test-worker", "--directory", directory, "--visibility", "private"], {
    isTTY: true,
    onResult: (value) => {
      result = value;
    },
    prompts: {
      select: async (config) => {
        assert.equal(config.initialValue, "worker");
        return "worker";
      },
      multiselect: async () => ["kv", "d1", "r2"],
      text: async (config) => {
        const type = config.message.split(" ")[0];
        for (const answer of answers[type]) {
          const issue = config.validate?.(answer);
          if (issue) {
            feedback.push(issue);
            continue;
          }
          return answer;
        }
        assert.fail(`No accepted answer for ${type}`);
      },
      confirm: async () => false,
      isCancel: () => false,
    },
  });
  assert.equal(result.ok, true);
  assert.equal(feedback.length, 2);
  assert.match(feedback[0], /TEST.*KV/);
  const manifest = JSON.parse(await readFile(join(directory, "resources.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest.resources), ["TEST", "DB", "FILES"]);
});
test("template selection is available in help, dry-run and interactive creation", async (t) => {
  const parent = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-cli-templates-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const help = JSON.parse((await cli(["--help", "--json"])).stdout);
  assert.deepEqual(help.data.templates, ["worker", "web-app"]);
  for (const template of help.data.templates) {
    const preview = await cli([
      "create",
      "test-project",
      "--template",
      template,
      "--directory",
      join(parent, template),
      "--dry-run",
      "--json",
    ]);
    assert.equal(preview.code, 0);
    assert.equal(JSON.parse(preview.stdout).data.template, template);
  }
  const invalid = await cli([
    "create",
    "test-project",
    "--template",
    "nextjs",
    "--directory",
    join(parent, "invalid"),
    "--json",
  ]);
  assert.equal(invalid.code, 2);
  assert.deepEqual(await readdir(parent), []);
  let result;
  await main(
    [
      "create",
      "test-project",
      "--visibility",
      "private",
      "--directory",
      join(parent, "interactive"),
    ],
    {
      isTTY: true,
      onResult: (value) => {
        result = value;
      },
      prompts: {
        select: async (config) => {
          assert.deepEqual(
            config.options.map((option) => option.value),
            help.data.templates,
          );
          return "web-app";
        },
        multiselect: async () => [],
        confirm: async () => false,
        isCancel: () => false,
      },
    },
  );
  assert.equal(result.data.template, "web-app");
});
test("duplicate binding flags return actionable conflict details without writing any files", async (t) => {
  const parent = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-binding-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const result = await cli([
    "create",
    "test-worker",
    "--directory",
    join(parent, "project"),
    "--resource",
    "kv:TEST",
    "--resource",
    "d1:TEST",
    "--non-interactive",
    "--json",
  ]);
  assert.equal(result.code, 3);
  const error = JSON.parse(result.stdout).error;
  assert.equal(error.code, "BINDING_CONFLICT");
  assert.deepEqual(error.details, {
    binding: "TEST",
    existingType: "kv",
    requestedType: "d1",
    suggestedBinding: "DB",
  });
  assert.match(error.message, /KV/);
  assert.match(error.message, /DB/);
  assert.deepEqual(await readdir(parent), []);
});
test("interactive add validates against persisted bindings; explicit identical flags never prompt", async (t) => {
  const parent = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-add-wizard-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, "project");
  const created = await cli([
    "create",
    "test-worker",
    "--directory",
    directory,
    "--resource",
    "kv:TEST",
    "--json",
  ]);
  assert.equal(created.code, 0);
  let result;
  await main(["add", "d1", "--directory", directory], {
    isTTY: true,
    onResult: (value) => {
      result = value;
    },
    prompts: {
      isCancel: () => false,
      text: async (config) => {
        assert.equal(config.initialValue, "DB");
        assert.match(config.message, /env.DB/);
        assert.match(config.validate("TEST"), /already exists.*KV/);
        assert.equal(config.validate("DB"), undefined);
        return "DB";
      },
    },
  });
  assert.equal(result.data.binding, "DB");
  await main(["add", "kv", "--binding", "TEST", "--directory", directory], {
    isTTY: true,
    onResult: (value) => {
      result = value;
    },
    prompts: {
      text: () => assert.fail("Explicit binding must not open a prompt"),
      isCancel: () => false,
    },
  });
  assert.equal(result.data.unchanged, true);
  const manifest = JSON.parse(await readFile(join(directory, "resources.json"), "utf8"));
  assert.equal(manifest.resources.TEST.type, "kv");
  assert.equal(manifest.resources.DB.type, "d1");
});
test("add do accepts a class name and reports the required application export", async (t) => {
  const dir = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-cli-do-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "worker");
  const created = await cli(["create", "test-worker", "--directory", root, "--json"], dir);
  assert.equal(created.code, 0);
  const added = await cli(
    [
      "add",
      "do",
      "--binding",
      "RATE_LIMITER",
      "--class-name",
      "RateLimiter",
      "--directory",
      root,
      "--json",
    ],
    dir,
  );
  assert.equal(added.code, 0);
  const result = JSON.parse(added.stdout);
  assert.deepEqual(result.data.resource, { type: "do", className: "RateLimiter" });
  assert.ok(result.nextActions.some((action) => action.includes("RateLimiter")));
  const manifest = JSON.parse(await readFile(join(root, "resources.json"), "utf8"));
  assert.deepEqual(manifest.resources.RATE_LIMITER, {
    type: "do",
    className: "RateLimiter",
  });
  const wrongType = await cli(
    ["add", "kv", "--binding", "CACHE", "--class-name", "Cache", "--directory", root, "--json"],
    dir,
  );
  assert.equal(wrongType.code, 2);
  assert.equal(JSON.parse(wrongType.stdout).error.code, "INVALID_INPUT");
});
