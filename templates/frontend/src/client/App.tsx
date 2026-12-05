import { useState } from "react";

export default function App() {
  const [count, setCount] = useState(0);
  return (
    <main>
      <h1>__PROJECT_NAME__</h1>
      <p>React application served with Workers Static Assets.</p>
      <button onClick={() => setCount((value) => value + 1)}>Count: {count}</button>
      <p>Edit <code>src/client/App.tsx</code> to update this page.</p>
    </main>
  );
}
