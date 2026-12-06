# 代理程式操作規範

代理程式可執行完整的已核准流程，不必在每個安全步驟之間再次詢問，
但操作不得超出授權的帳號、儲存庫、資源與部署範圍。

## 探索、預覽、核准、執行與驗證

```sh
cf-stack --help --json
cf-stack create demo-service --resource d1:DB --non-interactive --json --dry-run
cf-stack create demo-service --resource d1:DB --non-interactive --json
cf-stack setup --directory demo-service --account <id> --repo <owner/name> \
  --non-interactive --json --dry-run
```

取得授權後，以 `--yes` 重新執行 setup。
只有在首次 commit/push 與部署也已授權時，才加上 `--deploy`。

已有 main 分支的專案使用共用的[正式環境協調機制](production-guard.md)。
請讓 CLI 取得及釋放租約，不要取消或重跑使用中的 guard、
更改協定，或繞過它直接修改正式環境。
新空儲存庫必須先完成初始設定，再做首次 push。

身分驗證使用 `gh auth login` 的瀏覽器或裝置核准，
以及明確提供的 `CF_STACK_BOOTSTRAP_TOKEN` 或 `cf auth login`。
不得透過讀取憑證檔案繞過驗證，也不得印出或保存 token 值。

## JSON 格式

成功：

```json
{
  "schemaVersion": 1,
  "ok": true,
  "command": "add",
  "data": { "type": "d1", "binding": "DB", "remoteChanges": false },
  "nextActions": ["Review git diff", "npm run check"]
}
```

失敗：

```json
{
  "schemaVersion": 1,
  "ok": false,
  "error": {
    "code": "CONFIRMATION_REQUIRED",
    "message": "Review the remote operation scope first.",
    "retryable": false,
    "documentation": "https://maxam2017.github.io/cf-stack/agents.html"
  }
}
```

`data` 欄位依指令而異。錯誤細節可包含完成的步驟、工作流程網址及建議的預覽指令。
不要把 stderr 的進度訊息當成協定。成功或失敗結果都不會回傳 secrets。
上例保留 CLI 實際使用的英文訊息與欄位名稱。

`BINDING_CONFLICT`（結束碼 3）的錯誤細節包含 `binding`、`existingType`、
`requestedType` 與 `suggestedBinding`。綁定是程式碼識別字，不是 Cloudflare
資源名稱。請為**新**資源選擇未使用的綁定，不要為了解決衝突自動刪除或重新命名既有綁定。
實體名稱儲存在 resources.json，必須保持穩定。

## 重試規則

1. 閱讀錯誤代碼與連結文件，檢查 `status`。
2. 修正缺少的輸入、權限或可恢復的服務錯誤。
3. 重跑同一個已核准操作。Setup 保留已完成的資源，並替換未送達的孤立憑證；
   add 對相同綁定具有冪等性。
4. 若帳號、儲存庫、資源識別、費用授權或破壞性操作範圍會改變，請停止。

不要無限重試。`retryable` 表示可能恢復，不表示立即重跑就會成功。

## 儲存庫操作

建立時以 `--template worker|web-app` 選擇範本，
預設 worker，儲存於 `project.template`；舊版可能沒有此欄位。
web-app 保留 `ASSETS`，以 React Router SSR 渲染，
`/health` 與 `/api/*` 是 JSON resource routes。
不要將伺服器綁定或 secrets 放進會打包給瀏覽器的模組，
並將 `VITE_*` 變數視為公開值。
`add` 不會轉換範本或覆寫應用程式碼。

請閱讀產生的 `AGENTS.md`。`resources.json` 是標準資源設定來源。
應用程式值使用 `cf-stack add secret NAME`、`cf-stack env set NAME --stdin`
（或隱藏提示）、`npm run env:seal` 及提交的 `.env.age`。
絕不以參數傳值、不印出值，也不繞過公開儲存庫防護。
CI 身分是正式環境的 `AGE_KEY` secret，只能在明確核准下以
`cf-stack env ci-key --yes` 建立。
直接傳入 argv，不要把使用者輸入插入 shell 字串。
提交前檢查 diff；setup 不會在既有儲存庫自動提交無關變更。
觸發工作流程不等於成功，須確認執行結果與該 revision 的 `/health`。

首次部署驗證通過後，setup 將 workers.dev URL 寫入 repository website（homepage），
description 保留 `cf-stack-<project UUID>` 作為所有權標記。
可重跑 setup 重試 metadata 更新。

不得弱化保護機制、把 environment secrets 換成 repository secrets、
停用 Terraform 鎖定、為了診斷而查看 secret 值，或上傳 state/plan 成品。
SQL 遷移必須獨立審查，不能只看 Terraform plan。
