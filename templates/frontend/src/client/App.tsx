import { useState } from "react";

const DOCS = "__CF_STACK_DOCS__/templates.html";

export default function App() {
  const [count, setCount] = useState(0);
  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <span className="brand">
            <span className="brand-dot" aria-hidden="true" />
            __PROJECT_NAME__
          </span>
          <span className="badge">React · Vite</span>
        </div>
      </header>
      <main>
        <p className="eyebrow">Frontend template</p>
        <h1>__PROJECT_NAME__</h1>
        <p className="lede">
          A client-rendered React application served with Workers Static Assets. Edit{" "}
          <code>src/client/App.tsx</code> and Vite updates this page instantly.
        </p>
        <section className="card" aria-labelledby="state-title">
          <div className="card-header">
            <span id="state-title">Live component state</span>
            <span className="badge">Fast Refresh</span>
          </div>
          <div className="card-body">
            <button className="button" onClick={() => setCount((value) => value + 1)}>
              Count: {count}
            </button>
            <p className="hint">
              Edit the component while the server runs; this value survives hot updates.
            </p>
          </div>
        </section>
        <div className="grid">
          <section className="panel">
            <h2>Static assets</h2>
            <p>
              Built by Vite and served from the Worker&apos;s <code>ASSETS</code> binding.
            </p>
          </section>
          <section className="panel">
            <h2>Health checks</h2>
            <p>
              <code>/health</code> bypasses SPA fallback and returns the deployed revision.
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
        <span>Frontend template</span>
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
