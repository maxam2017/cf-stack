# cf-stack 使用文件

建立 TypeScript Cloudflare Workers 專案，使用本機開發、
Terraform 資源管理與 GitHub Actions 部署。產生的專案不需要安裝 cf-stack 即可執行。

## 從這裡開始

| 你的目標                | 閱讀文件                       |
| ----------------------- | ------------------------------ |
| 選擇要製作的專案        | [專案教學](projects.md)        |
| 在本機執行第一個 Worker | [快速開始](getting-started.md) |
| 理解產生的專案          | [運作方式](how-it-works.md)    |

專案教學從新的目錄開始。你可以選擇 [Worker API](worker-project.md)、
[React 網頁應用程式](web-app-project.md)、[D1 資料庫 API](d1-project.md)
或 [Cache API 專案](cache-api.md)。開始本機開發不需要先設定雲端。

## 依任務尋找指南

- 使用[雲端設定](setup.md)準備部署。
- 使用[進階部署與 secrets 教學](tutorial.md)完成 CI、secrets 與復原流程。
- 使用[環境變數與 secrets](environment.md)管理應用程式值。
- 使用[資源](resources.md)新增綁定。

查詢指令與設定時，請閱讀 [CLI 參考](cli.md)與[範本參考](templates.md)。
維運時，請閱讀[安全與費用](security.md)、[疑難排解與復原](troubleshooting.md)
及[正式環境協調機制](production-guard.md)。
代理程式應閱讀[操作規範](agents.md)。

## 專案組成

| 元件             | 用途                                      |
| ---------------- | ----------------------------------------- |
| `resources.json` | 資源名稱、Worker 綁定、secret 名稱與 Cron |
| Terraform        | 管理應用程式的 KV、D1 與 R2 資源          |
| `.env.age`       | 提交至 Git 的加密應用程式值               |
| `cf`             | 本機開發、建置與 Worker 部署              |
| GitHub Actions   | 檢查、Terraform、遷移、部署與健康驗證     |
| cf-stack         | 建立專案、修改本機設定與可續接的雲端設定  |

各工具的管理範圍與部署順序，請見[運作方式](how-it-works.md)。

## CLI 使用方式

```sh
npx cf-stack create my-service --template worker --non-interactive
```

這個指令只寫入本機檔案，不設定雲端。互動式 `create` 在建立檔案後才詢問是否設定雲端。
`add` 只修改本機設定。使用 `--dry-run` 預覽變更，使用 `--json` 取得結構化輸出。
雲端設定需要 `--yes`；首次 commit、push 與部署另外需要 `--deploy`。

## 支援範圍

專案支援本機開發、使用個人 GitHub 帳號的單一正式環境，
以及使用獨立 Worker 的選用 [staging](staging.md)。
Setup 建立有所有權記錄的資源，不接管既有資源。
`worker` 範本是 Hono JSON API。`web-app` 範本使用 React Router v8 伺服器端渲染，
不是用戶端渲染的 SPA。

新專案部署 staging 後可啟用 [PR Preview](preview.md)。
目前不支援自動啟用計費、獨立資源刪除指令或原地範本升級。
Cron 觸發器、遠端 D1 遷移與 R2 後端鎖定競爭等驗證限制，
請見[發佈檢查清單](release.md)。

## 下一步

[選擇專案](projects.md)，或先[執行最小本機範例](getting-started.md)。
