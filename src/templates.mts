// Only differing application files are layered over the shared Worker scaffold.
// Infrastructure, credentials, migrations and production coordination stay shared.
export interface TemplateSpec {
  label: string;
  stack: string;
  layers: string[];
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}
export const templateCatalog: Record<string, TemplateSpec> = {
  worker: {
    label: "Worker",
    stack: "Hono + TypeScript",
    layers: ["base", "worker"],
    dependencies: { hono: "^4.13.23" },
  },
  "web-app": {
    label: "Web app",
    stack: "React Router + Vite + TypeScript",
    layers: ["base", "web-app"],
    dependencies: {
      isbot: "^5.2.5",
      react: "^19.3.1",
      "react-dom": "^19.3.1",
      "react-router": "8.5.3",
    },
    devDependencies: {
      "@react-router/dev": "8.5.3",
      "@types/react": "^19.0.0",
      "@types/react-dom": "^19.0.0",
    },
    scripts: {
      build: "node scripts/types.mjs && cf build",
      typecheck: "node scripts/types.mjs && react-router typegen && tsc --noEmit",
    },
  },
};
