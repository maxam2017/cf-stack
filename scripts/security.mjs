/**
 * Fail-closed local security gate. No account APIs, publication or source upload.
 * Only metadata/locations are reported; never print scanner source excerpts.
 */
import {
  access,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  writeFile,
  copyFile,
  unlink,
  chmod,
  realpath,
} from "node:fs/promises";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { run } from "../dist/process.mjs";
import { createProject } from "../dist/project.mjs";
import { checkSecurityPolicy } from "./security-policy.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const pins = JSON.parse(await readFile(join(root, "security/scanners.json"), "utf8"));
const scratch = await realpath(
  await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "cf-stack-security-")),
);
const evidence = { sourceRevision: "", checks: [] };
const save = async (name, data) =>
  writeFile(join(scratch, name), JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
const demand = (condition, message) => {
  if (!condition) throw new Error(message);
};
const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON from a security tool; output withheld.");
  }
};
const exec = (binary, args, cwd = root, env = {}) =>
  run(binary, args, { cwd, env, timeout: 300_000, allowFailure: true });
const passed = (check, data = {}) => {
  evidence.checks.push({ check, ...data });
  console.log(`PASS ${check}${Object.keys(data).length ? ": " + JSON.stringify(data) : ""}`);
};

async function audit(cwd, scope) {
  const result = await exec("npm", ["audit", "--json"], cwd);
  const data = json(result.stdout);
  demand(
    data.metadata?.vulnerabilities && !data.error,
    `Dependency audit could not complete: ${scope}`,
  );
  const summary = {
    counts: data.metadata.vulnerabilities,
    packages: Object.entries(data.vulnerabilities ?? {}).map(([name, value]) => ({
      name,
      severity: value.severity,
    })),
  };
  await save(`${scope}-audit.json`, summary);
  demand(
    result.code === 0 && summary.counts.total === 0,
    `Dependency advisories block release: ${scope}; see sanitized evidence.`,
  );
  passed(`${scope} dependency audit`, { advisories: 0 });
}

async function leakScan(binary, args, scope) {
  const report = join(scratch, `${scope}-gitleaks-redacted.json`);
  const result = await exec(binary, [
    ...args,
    "--redact=100",
    "--no-banner",
    "--log-level=error",
    "--report-format=json",
    "--report-path",
    report,
  ]);
  demand(result.code === 0 || result.code === 1, `Gitleaks could not complete: ${scope}`);
  await access(report);
  const raw = json(await readFile(report, "utf8"));
  const locations = raw.map((item) => ({
    rule: item.RuleID,
    path: item.File,
    line: item.StartLine,
    commit: item.Commit,
  }));
  await save(`${scope}-gitleaks.json`, locations);
  await unlink(report);
  demand(
    result.code === 0 && locations.length === 0,
    `Secret detections block release: ${scope}; matched values withheld.`,
  );
  passed(`${scope} secret scan`, { findings: 0 });
}

try {
  const policy = await checkSecurityPolicy();
  passed("offline release policy", policy);
  const head = await exec("git", ["rev-parse", "HEAD"]);
  const shallow = await exec("git", ["rev-parse", "--is-shallow-repository"]);
  demand(
    head.code === 0 && shallow.stdout.trim() === "false",
    "A full local Git checkout is required for history scanning.",
  );
  evidence.sourceRevision = head.stdout.trim();
  await audit(root, "repository");

  // Build a real tarball first; the evidence directory is outside package inputs.
  const packedResult = await exec("npm", ["pack", "--json", "--pack-destination", scratch]);
  demand(packedResult.code === 0, "npm pack failed; package output withheld.");
  const packedResponse = json(packedResult.stdout);
  const packed = Array.isArray(packedResponse)
    ? packedResponse[0]
    : Object.values(packedResponse)[0];
  const tarball = join(scratch, packed.filename);
  const packageSHA256 = createHash("sha256")
    .update(await readFile(tarball))
    .digest("hex");
  const inventory = packed.files.map((file) => file.path);
  const sensitive = inventory.filter(
    (name) =>
      /(^|\/)(?:\.env(?:\.|$)|.*\.(?:pem|key|tfstate|tfplan)$|\.cf-stack\/|\.git\/)/.test(name) &&
      !/(^|\/)\.env\.example(?:\.template)?$/.test(name),
  );
  demand(sensitive.length === 0, "Sensitive paths found in the npm artifact.");
  await save("artifact.json", { sha256: packageSHA256, files: inventory });
  passed("artifact inventory", { sha256: packageSHA256, files: inventory.length });
  const extracted = join(scratch, "artifact");
  await mkdir(extracted);
  demand(
    (await exec("tar", ["-xzf", tarball, "-C", extracted])).code === 0,
    "Cannot inspect npm tarball.",
  );

  // Pin both version and bytes. Never execute an unchecked downloaded scanner.
  const archive = pins.gitleaks.archives[`${process.platform}-${process.arch}`];
  demand(
    archive,
    "Gitleaks bootstrap supports macOS/Linux x64/ARM64; use the Linux security CI job on other systems.",
  );
  const response = await fetch(
    `https://github.com/gitleaks/gitleaks/releases/download/v${pins.gitleaks.version}/${archive.file}`,
    {
      signal: AbortSignal.timeout(60_000),
    },
  );
  demand(response.ok, "Cannot download pinned Gitleaks release.");
  const bytes = Buffer.from(await response.arrayBuffer());
  demand(
    createHash("sha256").update(bytes).digest("hex") === archive.sha256,
    "Gitleaks checksum verification failed.",
  );
  const archivePath = join(scratch, archive.file);
  await writeFile(archivePath, bytes);
  demand(
    (await exec("tar", ["-xzf", archivePath, "-C", scratch, "gitleaks"])).code === 0,
    "Cannot unpack verified Gitleaks.",
  );
  const gitleaks = join(scratch, "gitleaks");
  await chmod(gitleaks, 0o700);
  await leakScan(gitleaks, ["git", root, "--log-opts=--all"], "history");
  await leakScan(gitleaks, ["dir", extracted], "artifact");

  // Include uncommitted/untracked, nonignored files as well as committed history.
  const listing = await exec("git", [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  demand(listing.code === 0, "Cannot enumerate current source tree.");
  const snapshot = join(scratch, "current-tree");
  await mkdir(snapshot);
  for (const name of listing.stdout.split("\0").filter(Boolean)) {
    const source = join(root, name);
    const info = await lstat(source).catch(() => undefined);
    if (!info?.isFile()) continue; // Deleted files and symlinks are not followed.
    const target = join(snapshot, name);
    await mkdir(join(target, ".."), { recursive: true });
    await copyFile(source, target);
  }
  await leakScan(gitleaks, ["dir", snapshot], "current-tree");

  // Semgrep CE does not auto-detect .mts. Preserve bytes, normalize only names.
  const mirror = join(scratch, "typescript-source");
  await mkdir(mirror);
  const sources = (await readdir(join(root, "src"))).filter((name) => name.endsWith(".mts"));
  for (const source of sources)
    await copyFile(join(root, "src", source), join(mirror, source.replace(/\.mts$/, ".ts")));
  const semgrep = process.env.SEMGREP_BIN || "semgrep";
  const scannerEnv = {
    SEMGREP_APP_TOKEN: undefined,
    SEMGREP_SEND_METRICS: "off",
    SEMGREP_ENABLE_VERSION_CHECK: "0",
    SEMGREP_SETTINGS_FILE: join(scratch, "semgrep-settings.yml"),
  };
  const version = await exec(semgrep, ["--version"], root, scannerEnv);
  demand(
    version.code === 0 && version.stdout.trim() === pins.semgrep,
    `Install Semgrep ${pins.semgrep} and set SEMGREP_BIN to its executable.`,
  );
  const canary = join(scratch, "sast-canary.js");
  await writeFile(
    canary,
    [
      'import { spawn, execSync } from "node:child_process";',
      'import { createHash } from "node:crypto";',
      'spawn("example", [], { shell: true });',
      'eval("1");',
      'execSync("example");',
      "const options = { rejectUnauthorized: false };",
      'createHash("md5");',
    ].join("\n"),
  );
  const selftest = await exec(
    semgrep,
    [
      "scan",
      "--config",
      join(root, "security/semgrep.yml"),
      "--metrics=off",
      "--disable-version-check",
      "--no-git-ignore",
      "--json",
      canary,
    ],
    root,
    scannerEnv,
  );
  demand(selftest.code === 0, "SAST policy self-test could not run.");
  const positive = json(selftest.stdout);
  const ruleIds = (positive.results ?? []).map((result) => result.check_id);
  demand(
    !positive.errors?.length &&
      [
        "no-shell-subprocess",
        "no-eval",
        "no-shell-exec",
        "no-disabled-tls-verification",
        "no-weak-crypto-hash",
      ].every((id) => ruleIds.some((rule) => rule.endsWith(id))),
    "SAST policy self-test failed to detect a prohibited operation.",
  );
  await unlink(canary);
  passed("SAST policy detection self-test", { rules: 5 });
  const sast = await exec(
    semgrep,
    [
      "scan",
      "--config",
      join(root, "security/semgrep.yml"),
      "--metrics=off",
      "--disable-version-check",
      "--no-git-ignore",
      "--json",
      mirror,
      "templates",
      "scripts",
      "bin",
    ],
    root,
    scannerEnv,
  );
  demand(sast.code === 0, "SAST execution failed; scanner output withheld.");
  const sastData = json(sast.stdout);
  const findings = (sastData.results ?? []).map((item) => ({
    rule: item.check_id,
    path: item.path,
    line: item.start.line,
    severity: item.extra.severity,
  }));
  const scanned = sastData.paths?.scanned ?? [];
  const normalizedScanned = scanned.map((name) => relative(mirror, name));
  demand(
    sources.every((name) => normalizedScanned.includes(name.replace(/\.mts$/, ".ts"))),
    "SAST skipped a TypeScript implementation module.",
  );
  await save("sast.json", {
    version: pins.semgrep,
    rulesSHA256: createHash("sha256")
      .update(await readFile(join(root, "security/semgrep.yml")))
      .digest("hex"),
    normalizedTypeScriptModules: sources.length,
    scannedFiles: scanned.length,
    findings,
    errors: (sastData.errors ?? []).map(({ type, code, level }) => ({ type, code, level })),
  });
  demand(
    !sastData.errors?.length && findings.length === 0,
    "SAST findings/errors block release; source excerpts withheld.",
  );
  passed("local pinned SAST policy", {
    findings: 0,
    typeScriptModules: sources.length,
    files: scanned.length,
  });

  const consumer = join(scratch, "consumer");
  await mkdir(consumer);
  await writeFile(
    join(consumer, "package.json"),
    JSON.stringify({ name: "cf-stack-security-consumer", version: "1.0.0", private: true }),
  );
  demand(
    (
      await exec(
        "npm",
        ["install", tarball, "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund"],
        consumer,
      )
    ).code === 0,
    "Isolated consumer dependency resolution failed.",
  );
  await audit(consumer, "consumer");
  const signatures = await exec("npm", ["audit", "signatures"], consumer);
  demand(signatures.code === 0, "Registry signature verification failed.");
  passed("consumer registry signatures");
  const sbom = await exec("npm", ["sbom", "--omit=dev", "--sbom-format=cyclonedx"], consumer);
  demand(sbom.code === 0, "Cannot generate clean consumer SBOM.");
  await save("sbom.cdx.json", json(sbom.stdout));
  passed("clean consumer SBOM");
  for (const template of ["worker", "backend", "frontend", "fullstack"]) {
    const directory = join(scratch, template);
    await createProject({ name: `security-${template}`, directory, template });
    demand(
      (
        await exec(
          "npm",
          ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"],
          directory,
        )
      ).code === 0,
      `Cannot resolve ${template} dependencies.`,
    );
    await audit(directory, template);
  }
  await save("summary.json", { ...evidence, packageSHA256, status: "passed" });
  console.log(`Security evidence (local, nonsecret): ${scratch}`);
} catch (error) {
  await save("summary.json", { ...evidence, status: "failed" });
  console.error(
    error instanceof Error ? error.message : "Security check failed; details withheld.",
  );
  console.error(`Sanitized evidence: ${scratch}`);
  process.exitCode = 1;
}
