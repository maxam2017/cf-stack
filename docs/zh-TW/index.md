# cf-stack 使用文件

cf-stack 是用來建立 TypeScript Cloudflare Workers 專案的 CLI。
產生的專案使用 Terraform 管理資源，並透過 GitHub Actions 部署。
開發與部署不需要安裝 cf-stack。

```sh
npx cf-stack create
```

互動模式會詢問儲存庫的公開或私人設定，以及是否使用 KV、D1、R2、
Durable Object 綁定與 Cron。
可選擇 worker（Hono）或 web-app（React Router 伺服器端渲染）
[範本](templates.md)。
`create` 先產生本機檔案，再詢問是否設定雲端資源及部署。
`add` 只修改本機檔案。

## 專案組成

| 元件             | 用途                                                  |
| ---------------- | ----------------------------------------------------- |
| `resources.json` | 資源名稱、Worker 綁定、secrets 與 Cron 設定           |
| Terraform        | 管理應用程式的 KV、D1 與 R2 資源                      |
| `.env.age`       | age 加密的公開值與伺服器值                            |
| `cf`             | 初始設定、本機開發與 Worker 部署                      |
| GitHub Actions   | main 分支檢查、plan/apply、資料庫遷移、部署與健康檢查 |
| cf-stack         | 建立專案、新增資源及可續接的初始設定                  |

每個專案有獨立的私人 R2 狀態儲存桶與憑證。
狀態儲存桶在應用程式的 Terraform 狀態之外建立。

## CLI 使用方式

可使用互動模式，或以 `--non-interactive` 提供全部必要參數。
`--json` 輸出結構化結果；`--dry-run` 可預覽操作，不修改本機檔案或雲端資源。
Setup 會記錄完成的步驟，失敗後可繼續執行。

- [快速開始](getting-started.md)
- [完整教學](tutorial.md)
- [Cache API 教學](cache-api.md)
- [環境變數與 secrets](environment.md)
- [代理程式操作規範](agents.md)
- [安全與費用](security.md)

## 支援範圍

專案支援本機開發與單一正式環境，使用個人 GitHub 帳號。
Setup 只建立新資源，不接管既有資源。

web-app 範本以 React Router v8 在 Worker 上渲染頁面，再由瀏覽器 hydration；
目前沒有用戶端渲染的 SPA 範本。
目前不支援 staging 環境、PR 預覽、自動啟用計費、資源刪除指令或原地範本升級。

## 驗證狀態

已使用實際 Cloudflare 帳號及公開、私人 GitHub 儲存庫驗證設定與部署。
Cron 觸發器、遠端 D1 遷移，以及多個 Terraform 用戶端競爭 R2 後端鎖定，
仍需實際環境驗證。其餘項目見[發佈檢查清單](release.md)。
