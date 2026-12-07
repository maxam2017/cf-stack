# 建立伺服器端渲染的 Web 應用程式

建立全新的 React Router 應用程式，在 Worker 上渲染問候頁面並提供 JSON API。
你會在不使用瀏覽器的情況下驗證 HTML，並確認不存在的 API 路徑仍回傳 JSON。
不需要雲端帳號。

## 開始之前

安裝 Node.js **22.23.0**、npm 與 Git。本教學使用 Node.js 22.23.0。
CLI 與產生的專案要求 `^22.23.0 || >=24.22.0`。

檢查工具版本：

```sh
node --version
npm --version
git --version
```

使用教學指定版本時，`node --version` 應顯示 `v22.23.0`。
下載套件需要網路連線。本機步驟不需要 Terraform，也不需要登入
Cloudflare 或 GitHub。

## 1. 建立專案

在存放專案的目錄執行：

```sh
npx cf-stack create
```

選擇以下答案：

| 提示                                                           | 回答                   |
| -------------------------------------------------------------- | ---------------------- |
| Project name?                                                  | `hello-web`            |
| Project template?                                              | `web-app`              |
| GitHub repository visibility?                                  | Private                |
| Which resources do you need?                                   | 不選任何項目，按 Enter |
| Install project dependencies?                                  | No                     |
| Set up Cloudflare/GitHub and perform the first deployment now? | No                     |

指令只會建立本機檔案。可見性答案會記錄日後儲存庫的偏好，
不會建立 GitHub 儲存庫。

```sh
cd hello-web
npm install
```

應用程式使用 React Router v8、React 與 Vite。`workers/app.ts` 接收 Worker
請求。`app/routes.ts` 將網址對應到路由模組。
產生的 `/health` 路由會提供專案與版本資訊，供部署檢查使用。

## 2. 在伺服器上渲染問候頁面

將 `app/routes/home.tsx` 的全部內容替換為：

```tsx
import type { Route } from "./+types/home";

export function loader({ request }: Route.LoaderArgs) {
  const name = new URL(request.url).searchParams.get("name") ?? "reader";
  return { message: `Hello, ${name}!` };
}

export default function Home({ loaderData }: Route.ComponentProps) {
  return (
    <main>
      <h1>{loaderData.message}</h1>
      <p>This greeting was rendered on the Worker.</p>
      <a href="/api/greeting?name=Ada">Read the JSON greeting</a>
    </main>
  );
}
```

Loader 在 Worker 上執行。React Router 將結果傳給元件，並將頁面渲染為 HTML。
React 在瀏覽器中完成 hydration。

不要在元件程式碼中放入伺服器憑證。這個範例不需要密鑰或資源綁定。

## 3. 加入 JSON 端點

建立 `app/routes/greeting.ts`：

```ts
import type { Route } from "./+types/greeting";

export function loader({ request }: Route.LoaderArgs) {
  const name = new URL(request.url).searchParams.get("name") ?? "reader";
  return Response.json({ message: `Hello, ${name}!` });
}
```

這個模組沒有頁面元件，因此 React Router 將它視為資源路由。

將 `app/routes.ts` 的全部內容替換為：

```ts
import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("health", "routes/health.ts"),
  route("api", "routes/api.ts"),
  route("api/greeting", "routes/greeting.ts"),
  route("api/*", "routes/api-splat.ts"),
] satisfies RouteConfig;
```

保留 `app/routes/api.ts` 與 `app/routes/api-splat.ts` 原有內容。
這兩個檔案會為不存在的 API 路徑回傳 JSON 404 回應。也請保留 `/health`。
執行開發伺服器或型別檢查時，專案會產生 `+types` 檔案。
不要自行建立這些檔案。

## 4. 執行頁面與 API

啟動本機應用程式：

```sh
npm run dev -- --port 5173
```

在瀏覽器開啟 `http://localhost:5173/`。預期看到 **Hello, reader!**
標題與前往 JSON 端點的連結。

開啟 `http://localhost:5173/?name=Ada`。標題會變成 **Hello, Ada!**。
修改 `home.tsx` 的段落文字並儲存。Vite 會在本機開發期間更新頁面。

在另一個終端機請求 HTML：

```sh
curl -sS "http://localhost:5173/?name=Ada"
```

預期取得包含 `<h1>Hello, Ada!</h1>` 的 HTML 文件。
curl 不會執行瀏覽器 JavaScript，因此這個回應能驗證伺服器端渲染。

請求 JSON 端點：

```sh
curl -i "http://localhost:5173/api/greeting?name=Ada"
```

預期 HTTP `200`、JSON 內容類型，以及以下內容：

```json
{ "message": "Hello, Ada!" }
```

沒有查詢字串時，`/api/greeting` 回傳 `{"message":"Hello, reader!"}`。

檢查 API 備援路由與健康路由：

```sh
curl -i http://localhost:5173/api/missing
curl -sS http://localhost:5173/health
```

第一個請求回傳 HTTP `404` 與 `{"error":"Not found"}`，而不是 HTML 頁面。
第二個請求回傳包含 `ok: true`、`projectId` 與 `revision` 的 JSON。

## 5. 檢查正式環境建置

在專案目錄執行：

```sh
npm run check
```

預期產生的測試、路由型別產生、TypeScript 檢查與正式環境建置皆成功。
這個指令不會部署。按 Ctrl+C 停止開發伺服器。

## 繼續開發

你已在同一個 Worker 中建立伺服器端渲染頁面與 JSON API。
產生的專案不需要安裝 cf-stack 就能執行。

- 從[資源參考](resources.md)查詢資料綁定，或另做一個 [D1 筆記 API](d1-project.md)。
- 透過 [Worker 專案](worker-project.md)建立獨立的 Hono API。
- 回到[專案](projects.md)選擇其他起點。
- 準備部署時，依照 [Cloudflare 與 GitHub 設定](setup.md)操作。
  該指南需要雲端帳號與遠端變更授權。
