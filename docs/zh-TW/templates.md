# 專案範本

想從頭做出 app，請跟著 [JSON API](worker-project.md) 或
[SSR 網站](web-app-project.md)專案操作。本篇比較各範本產生的檔案與支援行為。

建立專案時可指定範本：

```sh
npx cf-stack create my-api --template worker
npx cf-stack create my-app --template web-app
```

非互動模式未指定 `--template` 時使用 `worker`。
互動流程會詢問範本，預設選取 `worker`。

| 範本      | 技術組合                       | 應用程式進入點                    |
| --------- | ------------------------------ | --------------------------------- |
| `worker`  | Hono + TypeScript              | `src/app.ts`、`src/index.ts`      |
| `web-app` | React Router v8 + Vite + React | `workers/app.ts`、`app/routes.ts` |

所有範本共用 resources.json、Terraform、狀態儲存桶、資料庫遷移、
production guard 及 GitHub 部署工作流程。
產生的專案在開發與部署時不依賴 cf-stack。

## Worker

使用 Hono 處理路由與 middleware。`src/app.ts` 定義 `/health` 與範例
`GET /api/hello`；`src/index.ts` 匯出 fetch 與 scheduled handler。
透過 `c.env` 取得資源綁定。
未預設加入輸入驗證、身分驗證、ORM 或 OpenAPI 產生器。

純 JSON API 請使用此範本。它沒有瀏覽器 bundle，也不處理靜態資源。

## Web app

React Router v8 以 framework mode 在 Worker 上做伺服器端渲染。
`workers/app.ts` 是 Worker 進入點，`app/routes.ts` 設定路由。
首頁的 `loader` 在伺服器執行，因此第一次回應就包含以 Worker 資料渲染的 HTML，
瀏覽器再進行 hydration。

Resource routes 直接回傳 JSON，不會被 HTML fallback 蓋掉：

- `GET /health` 回傳專案與 revision 資訊，並帶 `no-store`。
- `GET /api` 與未知的 `/api/*` 路徑回傳 JSON 404。

靜態資源會先由平台提供。`notFoundHandling` 設為 `none`，
因此不是 asset 的路徑都會進到 React Router，沒有 SPA fallback。
Cloudflare Vite plugin 不支援 React Router SPA mode，所以 `web-app` 一律使用 SSR。
可預先產生的頁面可在 `react-router.config.ts` 使用 `prerender`。

`ASSETS` 是 web-app 專案保留的綁定，不得用作 KV／D1／R2 綁定或應用程式 secret。

### 費用

每個 document request 都會執行 Worker，因為 HTML 是即時渲染。
hydration 後的用戶端導覽不會重新取得 document；
只有含伺服器 loader 的路由會呼叫 `.data` 端點。
若在意 Worker 執行次數，可使用 `prerender`、回應的 `Cache-Control`，
或 Cloudflare Cache Rules。

### Secrets 與邊界

Route module 會同時被打包進 server 與 browser bundle。
不要在可能進入用戶端的模組匯入伺服器專用模組或讀取 secrets。
伺服器專用程式請放在 `workers/`、`.server/` 模組，或由 resource route 保護。
`VITE_*` 變數會公開並寫入前端 bundle。
以 `cf-stack add secret NAME` 宣告伺服器名稱，
再依[環境變數流程](environment.md)填入並密封值。

## 本機開發

```sh
cd my-app
npm install
npm run dev
```

Cloudflare Vite plugin 在本機 Workers runtime 執行程式碼及模擬資源綁定。
Worker 的伺服器程式碼修改後會自動重新載入，記憶體狀態可能重設。
`web-app` 另外透過 Vite HMR 提供 React 元件熱更新，
一個指令即可啟動前端與 Worker。

`npm run check` 執行產生專案的測試、TypeScript 檢查及正式建置。
`web-app` 會在型別檢查前產生 React Router 路由型別。
CI 仍需 `package-lock.json`。其他套件管理工具可啟動 cf-stack，
但產生專案的依賴請使用 npm 安裝。

## 部署與設定

使用一般的 [setup 流程](setup.md)。
即使沒有應用資源，`web-app` 仍需專案專屬的 R2 狀態儲存桶。
`npm run build` 建置 Worker；`web-app` 會一起建置前端靜態資源，
部署時以 `cf deploy --prebuilt --no-provision` 使用該產物。

選擇的範本記錄在 resources.json 的 `project.template`。
沒有此欄位的舊版專案視為 worker。
修改欄位不會轉換既有應用程式檔案，目前不支援自動切換或升級範本。
`add` 會保留範本選擇及使用者程式碼。

## 從 0.3.0 遷移

0.4.0 移除 `backend`、`frontend` 與 `fullstack`，改為 `worker` 與 `web-app`。
既有專案不會原地轉換：

- Hono API 專案對應到 `worker`；`src/app.ts` 與 `src/index.ts` 的結構已經相同。
- SPA 或 SPA + Hono 專案沒有直接升級路徑。請建立 `web-app` 專案，
  手動搬移路由與伺服器程式碼。目前沒有原地轉換範本的指令。
