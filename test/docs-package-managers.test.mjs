import test from "node:test";
import assert from "node:assert/strict";
import { convertCommands, packageManagers } from "../scripts/docs-package-managers.mjs";

test("documentation commands support npm, pnpm, modern Yarn and Bun", () => {
  const source =
    "npx cf-stack create my-service \\\n  --resource d1:DB\ncd my-service\nnpm install\nnpm run dev\nnpm test";
  for (const manager of packageManagers) {
    const converted = convertCommands(source, manager);
    assert.match(converted, /--resource d1:DB\ncd my-service/);
    if (manager === "npm") assert.equal(converted, source);
    else {
      assert.ok(
        converted.startsWith(
          {
            pnpm: "pnpm dlx",
            yarn: "yarn dlx",
            bun: "bunx",
          }[manager] + " cf-stack create",
        ),
      );
      assert.ok(converted.includes(`npm install\n${manager} run dev\n${manager} run test`));
    }
  }
});

test("conversion preserves pinned packages, comments, secrets and registry commands", () => {
  for (const manager of packageManagers.slice(1)) {
    assert.match(
      convertCommands("npx --yes npm@12.2.3 stage publish --access public", manager),
      /npm@12\.2\.3 stage publish --access public$/,
    );
    const unchanged =
      "# npm install\nnpm install\nexport CF_STACK_BOOTSTRAP_TOKEN=...\nnpm ci\nnpm pack --dry-run\nnpm publish\nnpm trust list cf-stack\nnpm stage approve example\ncf-stack setup --yes";
    assert.equal(convertCommands(unchanged, manager), unchanged);
  }
  assert.throws(() => convertCommands("npm install", "unknown"), /Unknown package manager/);
});
