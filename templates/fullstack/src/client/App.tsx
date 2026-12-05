import { useState } from "react";

export default function App() {
  const [message, setMessage] = useState("API not requested.");
  const [loading, setLoading] = useState(false);
  async function loadMessage() {
    setLoading(true);
    try {
      const response = await fetch("/api/hello");
      if (!response.ok) throw new Error("Request failed");
      const body: { message: string } = await response.json();
      setMessage(body.message);
    } catch {
      setMessage("Unable to load the API response.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <main>
      <h1>__PROJECT_NAME__</h1>
      <p>React frontend and Hono API in one Worker.</p>
      <button onClick={loadMessage} disabled={loading}>{loading ? "Loading…" : "Call /api/hello"}</button>
      <p role="status">{message}</p>
      <p>Edit <code>src/client/App.tsx</code> or <code>src/app.ts</code>.</p>
    </main>
  );
}
