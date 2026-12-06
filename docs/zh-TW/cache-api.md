# Cache API 教學

Workers Cache API 會將 HTTP 回應儲存在處理請求的資料中心附近，適合重複
讀取的公開 GET 回應，但它不是全球一致的快取、耐久資料庫，也不能取代
KV 或 D1。各地點的快取彼此獨立，項目也可能被淘汰。

以下範例使用產生的 Hono Worker 範本。請在專案目錄執行指令。

## 教學一：快取公開 JSON endpoint

### 步驟 1：建立專案

執行互動式精靈：

```sh
npx cf-stack create
```

專案名稱輸入 `cache-demo`，範本選 `worker`，儲存庫可見度選 `Private`。
不選額外資源。接受安裝依賴，接著拒絕 Cloudflare 設定與部署。

<details>
<summary>改用直接指令</summary>

```sh
npx cf-stack create cache-demo --non-interactive --json --install
cd cache-demo
```

</details>

預期結果：產生已安裝依賴、含有 `src/index.ts` 與本機 `dev` 指令的 Worker 專案。
不需要 Cloudflare 帳號，也不會部署。

```sh
cd cache-demo
```

### 步驟 2：加入 cache-aside 路由

將 `src/index.ts` 替換為：

```ts
import { Hono } from "hono";

type Env = { CACHE_TTL?: string };
const app = new Hono<{ Bindings: Env }>();

app.get("/api/catalog", async (c) => {
  const cache = caches.default;
  const key = new Request(new URL(c.req.url).toString(), { method: "GET" });
  const cached = await cache.match(key);
  if (cached) {
    const response = new Response(cached.body, cached);
    response.headers.set("X-Cache", "HIT");
    return response;
  }

  const response = Response.json(
    { items: ["notebook", "pen"], generatedAt: new Date().toISOString() },
    { headers: { "Cache-Control": `public, max-age=${Number(c.env.CACHE_TTL ?? 60)}` } },
  );
  await cache.put(key, response.clone());
  response.headers.set("X-Cache", "MISS");
  return response;
});

export default app;
```

快取鍵是完整 URL。若查詢參數會改變回應，就要保留在鍵中。
不要用此路由快取個人或已驗證身分的資料。

### 步驟 3：在本機執行

```sh
npm run dev
```

連續兩次請求 `http://localhost:8787/api/catalog`。兩次都會包含 `items`
陣列；第一次標示 `X-Cache: MISS`，第二次可能是 `HIT`。
本機模擬適合檢查程式，但無法呈現正式環境各地點的快取分布。

### 步驟 4：選擇失效策略

較短的 `max-age` 可讓舊資料自然過期。已知物件 URL 時，可在更新成功後刪除快取鍵：

```ts
await caches.default.delete(new Request("https://example.com/api/catalog"));
```

只刪除應用程式擁有的鍵。快取回應不是資料來源；快取未命中時，請從 D1
或其他來源讀取權威資料。

## 教學二：安全地快取來源伺服器回應

此模式適用於公開資產，或來源伺服器成本較高的公開 API。請將來源 URL
替換成自己的 endpoint。

```ts
async function cachedOrigin(request: Request): Promise<Response> {
  const key = new Request("https://cache-key.example/products", { method: "GET" });
  const cached = await caches.default.match(key);
  if (cached) return new Response(cached.body, cached);

  const origin = await fetch("https://api.example.com/products");
  if (!origin.ok || origin.headers.has("Set-Cookie")) return origin;

  const response = new Response(origin.body, origin);
  response.headers.set("Cache-Control", "public, max-age=120");
  await caches.default.put(key, response.clone());
  return response;
}
```

請明確設計快取鍵，納入所有會影響結果的參數，也不要把 cookies 或
authorization headers 放入共用快取鍵。只快取成功、公開且可安全提供給
所有呼叫者的回應。

## 何時應改用其他服務

- 耐久的關聯式記錄與權威狀態使用 D1。
- 需要持久化、可全球存取的鍵值資料使用 KV。
- 物件儲存使用 R2。
- 需要單一協調點或每個物件強一致狀態時使用 Durable Object。
- 暫時性的 HTTP 回應加速才使用 Cache API。

Durable Object 綁定請參閱[資源設定](resources.md)。Cache API 是應用程式
程式碼，不是由 `resources.json` 管理的資源。
