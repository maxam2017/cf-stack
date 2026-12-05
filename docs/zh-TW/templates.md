# 專案範本

建立專案時可指定範本：

```sh
npx cf-stack create my-api --template backend
npx cf-stack create my-web --template frontend
npx cf-stack create my-app --template fullstack
```

非互動模式未指定 `--template` 時使用 `worker`。
互動流程會詢問範本，預設選取 `worker`。

| 範本        | 技術組合                  | 應用程式進入點                                     |
| ----------- | ------------------------- | -------------------------------------------------- |
| `worker`    | TypeScript Worker         | `src/index.ts`                                     |
| `backend`   | Hono + TypeScript         | `src/app.ts`、`src/index.ts`                       |
| `frontend`  | React + Vite + TypeScript | `src/client/App.tsx`、`src/index.ts`               |
| `fullstack` | React + Vite + Hono       | `src/client/App.tsx`、`src/app.ts`、`src/index.ts` |

所有範本共用 resources.json、Terraform、狀態儲存桶、資料庫遷移、
production guard 及 GitHub 部署工作流程。
產生的專案在開發與部署時不依賴 cf-stack。

## Worker

預設範本不含前端或路由函式庫，
提供 fetch、scheduled handler 及會驗證 revision 的 `/health` 端點。

## Backend

使用 Hono 處理路由與 middleware，範例 `GET /api/hello` 回傳 JSON。
透過 `c.env` 取得資源綁定。
未預設加入輸入驗證、身分驗證、ORM 或 OpenAPI 產生器。

## Frontend

React 在用戶端渲染 SPA，Vite 建置後由 Workers Static Assets 提供。
`index.html` 是用戶端進入點，應用程式放在 `src/client/`。
Worker 保留 `/health` 與 scheduled handler。

`/dashboard` 等頁面路徑由 SPA fallback 回傳前端頁面。
`/health`、`/api` 與 `/api/*` 優先交給 Worker。
未知 API 路徑回傳 JSON 404，不會回傳 SPA，包括純 frontend 範本。

Frontend 與 fullstack 的 `ASSETS` 綁定保留給靜態資源，
不得用作 KV／D1／R2 綁定或應用程式 secret。

## Fullstack

React 與 Hono 共用一個 Worker 與同一個 origin。
範例前端以相對網址呼叫 `/api/hello`，不需另外的 API server 或 CORS 設定。
資源存取及 secrets 應放在 `src/app.ts` 或其他伺服器端模組。

此範本是 SPA + API，不是 SSR framework。
不包含 Server Components、Server Actions、檔案式路由、框架層級快取或登入系統。
可依需求加入前端路由與資料驗證。

## 本機開發

```sh
cd my-app
npm install
npm run dev
```

Cloudflare Vite plugin 在本機 Workers runtime 執行程式碼及模擬資源綁定。
Backend 與 fullstack 的伺服器程式碼修改後會自動重新載入，
Worker 的記憶體狀態可能重設。
Frontend 與 fullstack 透過 Vite HMR 提供 React Fast Refresh，
一個指令即可啟動前端與 Worker。

`npm run check` 執行產生專案的測試、TypeScript 檢查及正式建置。
CI 仍需 `package-lock.json`。其他套件管理工具可啟動 cf-stack，
但產生專案的依賴請使用 npm 安裝。

## 部署與設定

使用一般的 [setup 流程](setup.md)。
即使沒有應用資源，frontend 仍需專案專屬的 R2 狀態儲存桶。
`npm run build` 建置 Worker；網頁範本會一起建置前端靜態資源，
部署時以 `cf deploy --prebuilt --no-provision` 使用該產物。

Secrets 放在 Worker environment，不放在前端程式碼。
`VITE_*` 變數會公開並寫入前端 bundle，請勿放入 secrets，
也不要從前端匯入伺服器端模組。以 `cf-stack add secret NAME` 宣告伺服器名稱，
再依[環境變數流程](environment.md)填入並密封值。

選擇的範本記錄在 resources.json 的 `project.template`。
沒有此欄位的舊版專案視為 worker。
修改欄位不會轉換既有應用程式檔案，目前不支援自動切換或升級範本。
`add` 會保留範本選擇及使用者程式碼。
