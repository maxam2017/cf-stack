# 運作方式

cf-stack 專案是獨立的應用程式儲存庫。cf-stack 建立專案檔案，並協助修改設定。
應用程式執行時不會呼叫 cf-stack，建置與部署腳本也不需要安裝這個 CLI。

## 一份資源宣告，各工具分工

`resources.json` 記錄專案識別、資源名稱、綁定、secret 名稱與 Cron 表達式。
綁定是 Worker 存取資源時使用的名稱，例如 `env.DB`，不是 Cloudflare 上的資源名稱。

各工具管理不同的部分：

| 工具或檔案                     | 管理範圍                                           |
| ------------------------------ | -------------------------------------------------- |
| cf-stack                       | 本機專案建立、資源宣告修改與可續接的初始設定       |
| Terraform                      | 建立應用程式的 KV namespace、D1 資料庫與 R2 bucket |
| `cloudflare.config.ts` 與 `cf` | Worker 設定、本機模擬、建置與發佈                  |
| GitHub Actions                 | 正式環境的執行順序與憑證                           |
| `.env` 與 `.env.age`           | 本機應用程式值與提交至 Git 的加密版本              |
| 應用程式碼                     | 路由、驗證、授權與應用程式行為                     |

`cf-stack add` 修改本機設定，不會建立雲端資源或撰寫應用程式邏輯。
自訂 `.tf` 檔案由你管理，cf-stack 不會改寫。

Durable Object 綁定與 SQLite 類別匯出依 Worker 部署生命週期處理，
不是由 Terraform 建立。你必須實作並匯出類別。
Cron 宣告設定排程呼叫，處理函式則由 Worker 提供。

## 本機開發與正式環境分開

`npm run dev` 透過 Cloudflare Vite plugin 在本機執行 Worker，並模擬綁定。
`web-app` 範本也提供 React 熱更新。
本機資料與正式環境資料分開。本機成功不代表已驗證雲端權限、正式環境遷移或帳號限制。

`worker` 範本使用 Hono 提供 JSON 路由。
`web-app` 範本在 Worker 上渲染 React Router 頁面，再由瀏覽器 hydration。
其 `/health` 與 `/api/*` 保持為 JSON 路由。`ASSETS` 保留給靜態資產。

## Setup 建立雲端所有權記錄

雲端設定建立有所有權記錄的 GitHub 儲存庫、production environment 與專案憑證。
儲存庫 description 中的 `cf-stack-<project UUID>` 是所有權標記。
Setup 不會接管其他專案的儲存庫或同名雲端資源。

每個專案有私人 R2 Terraform 狀態儲存桶。
Terraform state 記錄宣告資源與雲端資源的對應。
儲存桶與憑證在應用程式的 Terraform state 之外建立，
讓後端可以在 Terraform 執行前就存在。

Setup 將非機密的所有權與完成記錄寫入被 Git 忽略的 `.cf-stack/setup.json`。
這份記錄用於重試，不是 secrets 備份。
失敗時 setup 保留資源，不會刪除資料。

`--yes` 授權雲端設定。`--deploy` 另外授權首次 commit 與 push，
等待部署，並在 `/health` 驗證 revision。
完整權限與復原規範請見[雲端設定](setup.md)。

## GitHub Actions 部署正式環境

完成 setup 後，push 到 `main` 會執行產生的部署工作流程。
工作流程檢查並建置專案，執行 Terraform plan 與 apply，套用 D1 遷移，
發佈 Worker，最後驗證健康狀態與 revision。
正式環境發佈使用 `--no-provision`，避免 `cf` 建立由 Terraform 管理的資源。

Terraform 刪除與取代操作有破壞性變更防護，但這個防護不檢查 SQL。
D1 遷移必須獨立審查，並與仍在執行的 Worker 相容。

Setup 與 Deploy 共用[正式環境協調機制](production-guard.md)，
避免憑證輪替與部署同時執行。工作流程之外的直接正式環境寫入不受此機制保護。

## 應用程式值有獨立流程

`.env` 存放本機值，不提交至 Git。
`npm run env:seal` 將值加密為 `.env.age`，再與 metadata 和 recipients 一起提交。
正式環境的 `AGE_KEY` secret 讓 CI 能夠解密這些值。
私密 age 身分必須另外備份。

`VITE_*` 值是公開值，可能進入瀏覽器 bundle。
伺服器 secrets 不得進入瀏覽器程式碼。Git 中的加密不會讓瀏覽器值變成機密。
請見[環境變數與 secrets](environment.md)。

## 支援邊界

支援本機開發與使用個人 GitHub 帳號的單一正式環境。
新專案可在同一或不同 Cloudflare 帳號設定選用的 [staging](staging.md)，並使用獨立 Worker。
也可在 staging Worker 啟用 [PR Preview](preview.md)。
目前沒有自動啟用計費、資源刪除指令或原地範本升級。
Setup 建立新資源，不匯入既有資源。
web-app 範本是伺服器端渲染，不是用戶端渲染的 SPA。

## 下一步

[選擇專案](projects.md)開始製作，閱讀[範本參考](templates.md)查詢檔案位置，
或在準備部署時依[雲端設定](setup.md)操作。
