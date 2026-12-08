# 疑難排解

先執行 `cf-stack status --json` 與 `cf-stack doctor --json`。
不要在 issue 中貼上憑證、Terraform state、二進位 plan 或原始 token 回應。

| 錯誤                                                     | 處理方式                                                                                                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `INVALID_INPUT` / `INVALID_MANIFEST`                     | 閱讀 CLI 說明與 schema 並修正輸入，不要原樣重試                                                                                                                                      |
| `BINDING_CONFLICT`                                       | 為新資源選擇未使用的程式碼綁定，例如 KV `CACHE`、D1 `DB`、R2 `FILES`；不要改既有資源名稱來繞過                                                                                       |
| `CONFIRMATION_REQUIRED`                                  | 檢查 dry-run，確認範圍後以 `--yes` 授權 setup                                                                                                                                        |
| `DEPENDENCIES_MISSING` / `LOCKFILE_MISSING`              | 在產生的專案安裝 npm 依賴                                                                                                                                                            |
| `UNSUPPORTED_CF_VERSION`                                 | 還原固定版本的 cf 與 lockfile                                                                                                                                                        |
| `AUTH_ENV_CONFLICT`                                      | 移除 Global API key 環境變數，改用 `CF_STACK_BOOTSTRAP_TOKEN` 或 cf OAuth                                                                                                            |
| `TOKEN_PROVISIONING_REQUIRED`                            | Cloudflare 拒絕建立帳號 token；用 `cf auth whoami --json` 檢查 `account_api_tokens:create`，或建立有 Account API Tokens: Edit 的 Account API token 並設定 `CF_STACK_BOOTSTRAP_TOKEN` |
| `BOOTSTRAP_TOKEN_INSUFFICIENT`                           | 初始 token 須有 Account API Tokens: Edit 與全部待配置權限                                                                                                                            |
| `MISSING_PERMISSION`                                     | 憑證無法取得所需權限群組；確認帳號角色、scopes 或初始 token。Account Settings Read 等不可選取的基本群組，只要 token 建立 API 接受即可使用                                            |
| `ENVIRONMENT_UNAVAILABLE`                                | GitHub 拒絕 production environment 或 secrets；檢查 visibility、方案支援及 gh 管理權限，不會退回 repository secrets                                                                  |
| `GITHUB_SECRET_UPLOAD_FAILED`                            | GitHub 無法儲存 production environment secret；確認 gh 驗證後重試                                                                                                                    |
| `RESOURCE_EXISTS`                                        | 檢查所有權或換專案名稱，不要強制接管                                                                                                                                                 |
| `SETUP_TARGET_CHANGED`                                   | 還原原始識別與目標，或建立獨立專案                                                                                                                                                   |
| `SECRET_CONFLICT`                                        | 手動檢查自行配置的憑證，不會靜默覆寫                                                                                                                                                 |
| `R2_UNAVAILABLE`                                         | 手動啟用 R2，確認初始 token 的 R2 權限，再續接 setup                                                                                                                                 |
| `WORKERS_SUBDOMAIN_REQUIRED`                             | 在 Dashboard 初始化 workers.dev 後重試                                                                                                                                               |
| `R2_LOCK_PROBE_FAILED`                                   | 檢查權限範圍、傳播延遲與條件式寫入，不要停用鎖定                                                                                                                                     |
| `STATE_BUCKET_MISSING`                                   | 恢復 state，不要建立空白替代品                                                                                                                                                       |
| `DIRTY_WORKTREE`                                         | 自行檢查並 commit；setup 不會提交無關工作                                                                                                                                            |
| `GIT_REMOTE_CONFLICT` / `GIT_ROOT_CONFLICT`              | 修正儲存庫邊界，不要丟棄工作                                                                                                                                                         |
| `OPERATION_LOCKED`                                       | 檢查鎖定主機／PID，不要移除使用中的鎖定                                                                                                                                              |
| `PRODUCTION_GUARD_REQUIRED`                              | 安裝已提交的 guard 工作流程／腳本並更新 Deploy concurrency；`--yes` 不能略過                                                                                                         |
| `PRODUCTION_GUARD_ACTIVE` / `_TIMEOUT`                   | 等待記錄的 guard／部署結束，不要取消無關的使用中執行                                                                                                                                 |
| `PRODUCTION_GUARD_LOST` / `_EXPIRING`                    | 停止憑證操作，檢查 `productionLease`，以新租約重跑                                                                                                                                   |
| `PRODUCTION_GUARD_RELEASE_FAILED` / `_RECOVERY_REQUIRED` | 不要 push；手動取消前確認執行屬於這次 setup                                                                                                                                          |
| `PRODUCTION_GUARD_UNAVAILABLE` / `_IDENTITY_MISMATCH`    | 修正 Actions／Contents 權限，不要繞過互斥機制或取消識別不符的執行                                                                                                                    |
| `DESTRUCTIVE_CHANGE`                                     | 閱讀[破壞性變更](destructive-changes.md)                                                                                                                                             |
| `DEPLOYMENT_FAILED`                                      | 開啟 `workflowUrl`，修正程式碼、遷移或方案限制；資源會保留，再重跑 setup                                                                                                             |
| `HOMEPAGE_UPDATE_FAILED`                                 | 部署成功，但 website 更新失敗；修正 gh 管理權限後重跑 setup                                                                                                                          |
| `SMOKE_TEST_FAILED`                                      | 檢查發佈版本、DNS 與 runtime log，保留資料                                                                                                                                           |

## Setup 中途停止

閱讀 `completedSteps`，修正原因後以相同目標重跑。
Token 建立前已記錄待處理識別，因此可恢復未完成的送達；
替換憑證送達前，已送達的舊憑證仍有效。

雲端 API 無法原子式地建立資源並記錄本機所有權。
專案專屬的狀態儲存桶名稱與已記錄的建立意圖，可協助處理遺失的建立回應，
但不是密碼學上的所有權證明。

本機紀錄遺失時，請還原私人備份。
否則須檢查 Dashboard／儲存庫標記並記錄手動恢復流程。
V1 不提供用來猜測所有權的 `--adopt` 或 `--force`。

## 工作流程失敗

開啟錯誤回傳的工作流程網址。首次部署可能需要數分鐘。
Setup 會等待特定 commit，並驗證專案 UUID 與 revision。
重試可重跑失敗執行，但不能修正錯誤的程式碼或遷移。

可能含憑證的子程序診斷輸出會被刻意隱藏。
若需重現，請直接執行失敗的**非機密**檢查並遮蔽 log；
不要只為了取得詳細錯誤而直接建立 token。

請依部署摘要判斷是否適合重跑：

- **還沒開始 apply：** 先修正設定、state 存取或 plan 問題。若出現非預期變更，先審查再套用。
- **已開始 apply 或 D1 遷移：** 環境可能已部分更新。重跑前，比對 Terraform state、
  D1 遷移紀錄與指定的 revision，保留既有資源和已套用的 SQL。
- **Worker 已發佈：** 比對 `/health` 觀察到的 revision 與指定版本，再檢查
  Worker 部署紀錄和執行錯誤。若 schema 仍相容，可以重部署舊版 Worker，
  但這不會復原 D1 資料。

## 本機鎖定檔

本機操作共用 `.cf-stack/project.lock`。
同主機上已結束的 PID 可自動恢復；仍存活、其他主機或無法讀取的鎖定會拒絕操作。
手動移除前，須確認沒有使用中的操作，且只移除該鎖定檔；
不要刪除整個 `.cf-stack` 目錄來解鎖。
