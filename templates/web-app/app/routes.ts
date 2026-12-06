import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("health", "routes/health.ts"),
  route("api", "routes/api.ts"),
  route("api/*", "routes/api-splat.ts"),
] satisfies RouteConfig;
