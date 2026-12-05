// Convert launchers and script runners only. Generated CI requires npm's
// package-lock.json, so install and registry maintenance stay npm commands.
export const packageManagers = ["npm", "pnpm", "yarn", "bun"];

export function convertCommands(source, manager) {
  if (!packageManagers.includes(manager)) throw new Error("Unknown package manager");
  if (manager === "npm") return source;
  return source
    .split("\n")
    .map((line) =>
      line
        .replace(
          /^(\s*)npx\s+(?:(?:--yes|-y)\s+)?/,
          `$1${
            {
              pnpm: "pnpm dlx ",
              yarn: "yarn dlx ",
              bun: "bunx ",
            }[manager]
          }`,
        )
        .replace(
          /^(\s*)npm run ([\w:-]+)(.*)$/,
          (_, indent, script, args) => `${indent}${manager} run ${script}${args}`,
        )
        .replace(/^(\s*)npm test\s*$/, `$1${manager} run test`),
    )
    .join("\n");
}
