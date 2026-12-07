# 使用 Hono 建立 JSON API

建立全新的 Worker 專案，加入問候端點。你會在本機執行 API、檢查 JSON
回應，並加入測試。不需要 Cloudflare 或 GitHub 帳號。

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
下載 CLI 與專案相依套件需要網路連線。

## 1. 建立專案

在存放專案的目錄執行：

```sh
npx cf-stack create
```

依照下表回答提示：

| 提示                                                           | 回答                   |
| -------------------------------------------------------------- | ---------------------- |
| Project name?                                                  | `hello-api`            |
| Project template?                                              | `worker`               |
| GitHub repository visibility?                                  | Private                |
| Which resources do you need?                                   | 不選任何項目，按 Enter |
| Install project dependencies?                                  | No                     |
| Set up Cloudflare/GitHub and perform the first deployment now? | No                     |

可見性選項只會記錄日後設定的偏好，不會建立儲存庫。
指令會寫入新的 `hello-api` 目錄，不會佈建雲端資源。

自行安裝相依套件：

```sh
cd hello-api
npm install
```

產生的專案包含下列檔案：

- `src/app.ts` 定義 Hono 路由。
- `src/index.ts` 是 Worker 進入點。
- `resources.json` 記錄受管理資源。
- `test/worker.test.mjs` 包含初始測試。

保留產生的 `/health` 路由。部署檢查需要其中的專案與版本欄位。

## 2. 加入問候路由

開啟 `src/app.ts`。將以下路由插入 `app.onError(...)` 前方。
保留原有的匯入、`/health`、`/api/hello` 與錯誤處理函式。

```ts
app.get("/api/greeting", (c) => {
  const name = c.req.query("name") ?? "reader";
  return c.json({ message: `Hello, ${name}!` });
});
```

Hono 從查詢字串讀取 `name` 並回傳 JSON。未提供 `name` 時，使用 `reader`。
這個端點不會儲存資料。

## 3. 執行並呼叫 API

啟動本機 Worker：

```sh
npm run dev -- --port 5173
```

保持這個終端機執行。開發伺服器會在本機 Workers 執行環境執行程式，
不需要登入雲端帳號。

在另一個終端機執行：

```sh
curl -sS http://localhost:5173/api/greeting
```

預期 JSON：

```json
{ "message": "Hello, reader!" }
```

傳入名字：

```sh
curl -sS "http://localhost:5173/api/greeting?name=Ada"
```

預期 JSON：

```json
{ "message": "Hello, Ada!" }
```

檢查不存在的路由：

```sh
curl -i http://localhost:5173/api/missing
```

預期 HTTP `404`、JSON 內容類型，以及 `{"error":"Not found"}`。
檢查既有的健康端點：

```sh
curl -sS http://localhost:5173/health
```

預期回應包含值為 `true` 的 `ok`、`projectId` 與 `revision`。
這些值識別你產生的專案與執行中的建置版本。

## 4. 測試端點

建立 `test/greeting.test.mjs`，填入完整內容：

```js
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = {
  CF_STACK_PROJECT_ID: "test-project",
  CF_STACK_REVISION: "test-revision",
};

test("greeting uses a default name or the supplied name", async () => {
  for (const [query, message] of [
    ["", "Hello, reader!"],
    ["?name=Ada", "Hello, Ada!"],
  ]) {
    const response = await worker.fetch(
      new Request(`https://example.com/api/greeting${query}`),
      env,
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/json/);
    assert.deepEqual(await response.json(), { message });
  }
});
```

在專案目錄執行：

```sh
npm run check
```

預期初始測試與問候測試通過，接著完成型別檢查與正式環境建置。
這個指令不會部署。

按 Ctrl+C 停止開發伺服器。

## 繼續開發

你的 API 已能處理查詢參數、回傳 JSON，並以測試檢查回應。
產生的專案不需要安裝 cf-stack 就能執行。

- 透過 [D1 筆記 API 專案](d1-project.md)加入持久化資料。
- 在 [Web 應用程式專案](web-app-project.md)嘗試伺服器端渲染頁面。
- 回到[專案](projects.md)選擇其他起點。
- 準備部署時，依照 [Cloudflare 與 GitHub 設定](setup.md)操作。
  設定是獨立步驟，需要雲端帳號與遠端變更授權。
