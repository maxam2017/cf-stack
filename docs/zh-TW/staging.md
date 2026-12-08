# 將指定 commit 部署至 staging

新建立的 `worker` 與 `web-app` 專案包含選用的 **Deploy staging** 工作流程。
合併前可把已審查的 commit 部署到固定的測試環境。正式環境仍由 `main` 部署。

## 啟用 staging

先在同一個 checkout 完成正式環境 setup，並將 staging 工作流程提交至 `main`。
選擇 Cloudflare 帳號，先在該帳號啟用 R2 和 `workers.dev` 子網域：

```sh
cf-stack setup --staging --account <staging-account-id> --dry-run
cf-stack setup --staging --account <staging-account-id> --yes
```

互動模式可省略 `--account` 讓 CLI 詢問。CLI 使用既有 GitHub 儲存庫，建立私有 state bucket
與憑證，並設定和啟用 `staging` environment。若應用程式需要環境值，另外設定
`STAGING_APP_VALUES`。Setup 保留 `.cf-stack/staging-setup.json` 以便續接，不會部署 Worker。

可以明確選用正式環境的帳號。共用帳號時，staging 仍有獨立的 Worker、R2 state bucket
和受管的 KV／D1／R2 實體名稱，也會阻擋寫入自訂 Terraform 資源。憑證權限和使用額度
仍以帳號為範圍；若需要隔離權限和額度，請用不同帳號。

若要更新由 CLI 管理的 staging 憑證，先停用已開啟的 `CF_STACK_STAGING_ENABLED`、
`CF_STACK_PR_PREVIEW_ENABLED` 和 `CF_STACK_PR_PREVIEW_CLEANUP`，等 staging 和 Preview
的執行結束，再重跑 setup。Setup 會重新啟用 staging；Preview 的部署和清理要另外開啟。
Setup 不會接管既有憑證。

## 手動設定

1. 選擇已啟用 `workers.dev` 子網域與 R2 的 Cloudflare 帳號。
   為本專案建立私有的 staging state bucket，並建立只限該 bucket 的 R2 物件讀寫憑證。
   Staging 使用 `staging.tfstate` 和獨立的鎖。`cf-stack setup` 仍只設定正式環境。
2. 建立僅限 staging 帳號的 API token，授予帳號設定讀取、Workers Scripts 編輯
   及專案所用服務（KV、D1、應用 R2）的編輯權限。檢查自訂 Terraform 與外部
   服務網址也指向 staging，並使用測試資料。
3. 在 GitHub 建立 `staging` environment，限制只有 `main` 能觸發該環境部署。
   若 GitHub 方案支援，設定必要的審查者。依下表設定環境變數與 secrets，
   完成後將 **repository variable** `CF_STACK_STAGING_ENABLED` 設為 `true`。

| 範圍        | 名稱                               | 值                                                                               |
| ----------- | ---------------------------------- | -------------------------------------------------------------------------------- |
| 環境變數    | `STAGING_CLOUDFLARE_ACCOUNT_ID`    | Staging 帳號 ID                                                                  |
| 環境變數    | `CLOUDFLARE_PRODUCTION_ACCOUNT_ID` | 實際的正式帳號 ID                                                                |
| 環境變數    | `STAGING_TF_STATE_BUCKET`          | 專用的 staging state bucket 名稱                                                 |
| 環境變數    | `CF_STACK_STAGING_WORKER`          | `<project>-staging-<project-id 前 8 碼>`；PR Preview 需要                        |
| 環境變數    | `CF_STACK_STAGING_SHARED_ACCOUNT`  | 共用正式帳號時設 `true`，並使用 `<project>-staging-tfstate-<project-id 前 8 碼>` |
| 環境 secret | `STAGING_CLOUDFLARE_API_TOKEN`     | Staging 專用 API token                                                           |
| 環境 secret | `STAGING_R2_ACCESS_KEY_ID`         | Staging state bucket 的 access key ID                                            |
| 環境 secret | `STAGING_R2_SECRET_ACCESS_KEY`     | Staging state bucket 的 secret access key                                        |
| 環境 secret | `STAGING_APP_VALUES`               | 字串值的 JSON 物件；如果有宣告伺服器 secrets 就必須設定                          |

`STAGING_APP_VALUES` 提供 `resources.json` 宣告的伺服器值，也可包含公開的
`VITE_*` 建置值。Staging 不會解密正式環境的 `.env.age`，請使用獨立的值和憑證。

## 合併前驗證

1. 將審查過的 commit 推到同一個儲存庫的分支。該 commit 必須包含支援 staging
   的範本腳本。只能部署可信任的程式碼：指定的 commit 會控制建置、Terraform、遷移與部署。
2. 在 **Actions → Deploy staging → Run workflow** 選 `main` 作為工作流程來源，
   並填入候選 commit 的完整小寫 SHA。也可執行
   `gh workflow run staging.yml --ref main -f revision=<full-commit-sha>`。
3. 開啟執行摘要，從摘要打開已驗證的 `workers.dev` 網址。Worker 名稱為
   `<project>-staging-<project-id 前 8 碼>`。若修改了 D1 schema，請實際呼叫會讀寫
   新 schema 的端點；`/health` 驗證部署版本，不會測應用程式的查詢。
4. 驗證後再合併。後續的正式部署使用自己的 Worker、資源、憑證與 state。

Staging 與正式部署各自排隊。若部署失敗，摘要會列出失敗的階段、已完成的寫入步驟，
以及可能只套用一部分的步驟。Terraform 刪除與取代會被阻擋。重部署舊版 Worker
不會復原已套用的 D1 遷移。請使用相容的 schema，並在重跑前確認資料和 state。
詳見[疑難排解](troubleshooting.md)。

下次成功部署會更新同一個 staging Worker。首次部署後，可以選用 [PR Preview](preview.md)。
更新 CLI 不會自動修改已產生的專案。
