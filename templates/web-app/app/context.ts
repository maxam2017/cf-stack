import { createContext } from "react-router";

// The Worker sets this once per request; loaders and actions read it with
// context.get(cloudflareContext). Never import server-only modules in client code.
export const cloudflareContext = createContext<{
  env: Env;
  ctx: ExecutionContext;
}>();
