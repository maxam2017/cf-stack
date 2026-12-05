# 安全與費用

## 憑證範圍

- cf OAuth／refresh token 保留在 cf 本機的 keychain 儲存中。
- 初始 token 由 `CF_STACK_BOOTSTRAP_TOKEN`（或 `CLOUDFLARE_API_TOKEN`）
  讀取，只傳給 cf 子程序，不會保存、記錄或回傳。
- 建立 Account API token 需要 Account API Tokens: Edit，cf OAuth 不一定授予此權限。
  不接受 Global API key。
- 每個專案有獨立 API token，方便追蹤與撤銷。
- R2 state token 限制在專案的狀態儲存桶。
- 部署管理權限通常以**帳號**為範圍；獨立 token 不保證跨專案隔離。
- 應用 R2 需要較廣的管理權限，可能也能存取帳號內其他儲存桶，包括 state。
- API token 值不會寫入 setup 紀錄、Terraform 設定／state、指令參數或 JSON 診斷。

Secrets 透過 stdin 上傳到 GitHub environment secrets。
Setup 的子程序執行器會攔截並隱藏可能含敏感資訊的錯誤輸出。
Worker 應用程式 secrets 與部署憑證分開。

應用程式值使用[環境變數流程](environment.md)：明文 `.env` 僅留在本機
（mode 0600），提交的 `.env.age` 是 age 密文，`.env.recipients` 為公開資訊，
私密身分絕不提交。部署只在 runner 解密，透過 mode-0600 JSON 檔傳遞伺服器值，
若伺服器值出現在建置輸出則失敗。公開儲存庫預設會被拒絕，因為密文、鍵名、
recipients 與舊提交會永久可讀。

JSON 是機器協定，不是 secrets 傳輸管道。
不要把憑證放入參數或 resources.json。

## GitHub Actions

PR 檢查不會取得正式環境憑證。
Production environment 只允許 main，部署 concurrency 不會取消進行中的 apply。
Deploy 與 setup guard 共用會排隊的 `production` concurrency group，
避免憑證輪替與已載入 environment secrets 的部署重疊。
其他直接寫入者不會被序列化；程式碼與工作流程仍須由可信任的寫入者維護。

只有正式部署步驟取得憑證，一般測試及建置檢查不會。
部署腳本會從建置子程序環境移除 provider、backend 與 Worker secret 值。

State、plan 或暫存 secret 檔案不會上傳為成品。
暫存 Worker secret 及 Terraform plan 會在 `finally` 刪除，
但不保證從儲存裝置上進行鑑識等級的抹除。

## 費用

不會自動訂閱或升級方案；R2 必須事先啟用。
R2 免費額度以帳號計算，不是零費用上限。
應用儲存、操作及私人 GitHub 儲存庫的 Actions 用量可能產生費用。
建立資源時會列出所選範圍與警告。

狀態儲存桶使用 Standard 儲存、預設為私人，不會設定自動刪除生命週期。
請監控用量並保護 state 備份。

## 執行信任

CLI 會執行專案內的工具與設定。
只在已審查的可信任儲存庫執行 setup，不要對不可信的 PR 執行帶憑證的設定。
代理程式使用 `--yes` 代表範圍已獲授權，
不代表取代人員規範或讓任意程式碼變得安全。

cf-stack 與 Cloudflare 無隸屬關係。

## 相關文件

- [帳號 token 建立](https://developers.cloudflare.com/changelog/2026-10-01-account-api-token-provisioning/)
- [R2 token 衍生與範圍](https://developers.cloudflare.com/r2/api/tokens/)
- [R2 費用](https://developers.cloudflare.com/r2/pricing/)
- [GitHub environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
- [cf 部署行為](https://developers.cloudflare.com/cf/projects/)
