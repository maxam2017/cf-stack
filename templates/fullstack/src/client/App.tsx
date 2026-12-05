import { useState } from "react";

const DOCS = "__CF_STACK_DOCS__/templates.html";

type RequestState = "idle" | "loading" | "ok" | "error";

export default function App() {
  const [message, setMessage] = useState("API not requested.");
  const [state, setState] = useState<RequestState>("idle");
  async function loadMessage() {
    setState("loading");
    try {
      const response = await fetch("/api/hello");
      if (!response.ok) throw new Error("Request failed");
      const body: { message: string } = await response.json();
      setMessage(body.message);
      setState("ok");
    } catch {
      setMessage("Unable to load the API response.");
      setState("error");
    }
  }
  const label =
    state === "ok"
      ? "200 OK"
      : state === "error"
        ? "Error"
        : state === "loading"
          ? "Requesting"
          : "Idle";
  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <span className="brand">
            <span className="brand-dot" aria-hidden="true" />
            __PROJECT_NAME__
          </span>
          <span className="badge">React · Hono</span>
        </div>
      </header>
      <main>
        <p className="eyebrow">Fullstack template</p>
        <h1>__PROJECT_NAME__</h1>
        <p className="lede">
          A React SPA and a Hono API on one Worker and one origin. Client requests stay relative, so
          there is no CORS setup or second service.
        </p>
        <section className="card" aria-labelledby="api-title">
          <div className="card-header">
            <span id="api-title">GET /api/hello</span>
            <span className="badge">{label}</span>
          </div>
          <div className="card-body">
            <button className="button" onClick={loadMessage} disabled={state === "loading"}>
              {state === "loading" ? "Requesting…" : "Call /api/hello"}
            </button>
            <p className="status" role="status" data-state={state}>
              <span className="status-dot" aria-hidden="true" />
              {message}
            </p>
          </div>
        </section>
        <div className="grid">
          <section className="panel">
            <h2>Client</h2>
            <p>
              <code>src/client/App.tsx</code> renders the SPA and calls the API with a relative
              path.
            </p>
          </section>
          <section className="panel">
            <h2>Server</h2>
            <p>
              <code>src/app.ts</code> defines Hono routes, <code>/health</code> and binding access
              through <code>c.env</code>.
            </p>
          </section>
        </div>
        <div className="code-block">
          <div className="code-toolbar">
            <span>Terminal</span>
            <span>sh</span>
          </div>
          <pre>
            <code>npm run dev npm run check</code>
          </pre>
        </div>
        <p className="hint">
          Read <a href={DOCS}>the template reference</a> for routing, deployment and configuration.
        </p>
      </main>
      <footer className="site-footer">
        <span>Fullstack template</span>
        <span className="separator" aria-hidden="true">
          ·
        </span>
        <span>
          Edit <code>src/client/style.css</code> to change the theme.
        </span>
      </footer>
    </>
  );
}
