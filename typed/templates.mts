// Only differing application files are layered over the shared Worker scaffold.
// Infrastructure, credentials, migrations and production coordination stay shared.
export interface TemplateSpec {
  label: string;
  stack: string;
  layers: string[];
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}
export const templateCatalog: Record<string, TemplateSpec> = {
  worker: {
    label: "Worker",
    stack: "TypeScript Worker",
    layers: ["worker"],
  },
  backend: {
    label: "Backend",
    stack: "Hono + TypeScript",
    layers: ["worker", "backend"],
    dependencies: { hono: "^4.13.23" },
  },
  frontend: {
    label: "Frontend",
    stack: "React + Vite + TypeScript",
    layers: ["worker", "frontend"],
    dependencies: { react: "^19.3.1", "react-dom": "^19.3.1" },
    devDependencies: {
      "@types/react": "^19.0.0",
      "@types/react-dom": "^19.0.0",
      "@vitejs/plugin-react": "^5.2.0",
    },
  },
  fullstack: {
    label: "Fullstack",
    stack: "React + Vite + Hono",
    layers: ["worker", "backend", "frontend", "fullstack"],
    dependencies: { hono: "^4.13.23", react: "^19.3.1", "react-dom": "^19.3.1" },
    devDependencies: {
      "@types/react": "^19.0.0",
      "@types/react-dom": "^19.0.0",
      "@vitejs/plugin-react": "^5.2.0",
    },
  },
};
