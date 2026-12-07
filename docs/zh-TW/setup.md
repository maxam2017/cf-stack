# 雲端設定

## Setup 執行內容

1. 檢查固定版本的 cf、Terraform、個人 GitHub 帳號及權限。
2. 建立以 `cf-stack-<project UUID>` 為 description 的儲存庫。
   已有 main 分支時，取得正式環境的協調鎖定。
3. 設定 production 只允許 main，保留既有保護規則。
4. 以固定且專案專屬的名稱建立私人 Standard 狀態儲存桶。
5. 使用初始設定憑證，建立專案的 state 與部署 token。
6. 驗證 R2 讀寫及條件式建立行為。
7. 透過 gh stdin 寫入 environment secrets，並設定非機密環境變數。
8. 只有加上 `--deploy` 時：必要時建立首次 commit、push 到 main，
   等待工作流程，驗證 `/health` 的專案識別與 revision，
   再將驗證過的網址設為 repository website。

狀態儲存桶、Workers 子網域與 API token 屬於初始設定，
不納入應用程式本身的 Terraform 狀態。

Cron 觸發器計入帳號方案限制。Workers Free 每個帳號最多五個。
若 `resources.json` 的設定超出限制，Worker 可能已發佈，但觸發器更新失敗。
請減少 `crons` 項目或升級方案後重跑 setup。既有資源與憑證會保留。

## Cloudflare 授權

先使用 cf OAuth：

```sh
npx cf auth login --use-keyring
```

完成瀏覽器授權後，直接執行 setup。此路徑已在實際環境驗證。
`--use-keyring` 控制憑證儲存方式，不會增加權限。

若 setup 回報缺少建立帳號 token 的權限，
可用 `npx cf auth whoami --json` 檢查授權；
setup 需要 `account_api_tokens:create`。
若授權不含此權限，再使用手動 token 備案。

### 手動 token 備案

建立 Account API token 需要 **Account API Tokens: Edit**。
可明確提供初始設定 token：

1. 在 **Manage account → Account API tokens** 建立 Account API token，授予：
   - Account API Tokens: Edit
   - Account Settings: Read
   - Workers Scripts: Edit
   - Workers KV Storage: Edit（使用 KV 時）
   - D1: Edit（使用 D1 時）
   - Workers R2 Storage: Edit（狀態儲存桶與應用 R2）
   - Workers R2 Storage Bucket Item: Edit（所有儲存桶；用於 state 憑證）
2. 僅在 setup 使用：`export CF_STACK_BOOTSTRAP_TOKEN=...`。
   也接受 `CLOUDFLARE_API_TOKEN` 作為備用來源。不要透過指令參數傳遞 secrets。
3. 可行時設定到期時間或 IP 限制。Setup 只將值傳給 cf 子程序，不寫入或回傳。

不接受 Global API key。
初始憑證不能授予自己沒有的權限，缺少子權限時會回傳 `MISSING_PERMISSION`。
明確設定的 `CF_STACK_BOOTSTRAP_TOKEN` 或 `CLOUDFLARE_API_TOKEN`
優先於 OAuth；若要改用 cf 登入，請先取消這些環境變數。

若後續不需要 `cf-stack add` 加上 setup 輪替憑證，可在完成後撤銷初始 token。

## GitHub

使用 `gh auth login --scopes workflow`。
登入身分須擁有目標個人儲存庫，且能建立及設定儲存庫、寫入 Actions secrets
並 push 工作流程。使用 HTTPS push 時，若尚未設定 Git credential helper，
請自行執行 `gh auth setup-git`。

Setup 不透過 visibility 推斷方案能力，而是實際寫入與驗證 environment secrets。
若 GitHub 拒絕（例如方案或 visibility 限制），會在建立 Cloudflare 資源前
以 `ENVIRONMENT_UNAVAILABLE` 停止。不會將私人儲存庫改成公開，
也不會退回使用 repository secrets。

需要續接 setup 時，請保留 description 的所有權標記。
舊版 `cf-stack:<project UUID>` description 與 `cf-stack-<project UUID>`
topic 都可辨識，之後會統一以 description 記錄。
首次部署驗證成功後，workers.dev URL 寫入 repository website
（GitHub 的 homepage），不是 description。
不屬於本專案的既有 repo、Worker 或狀態儲存桶會造成衝突。

## Environment 設定

部署 secrets：

- `CLOUDFLARE_API_TOKEN`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- 專案有 `.env.age` 時需要 `AGE_KEY`

應用程式值請使用[環境變數流程](environment.md)。以
`cf-stack add secret NAME` 宣告伺服器名稱、填入 `.env`、執行
`npm run env:seal`，並提交 `.env.age` 與 `.env.recipients`。`AGE_KEY` 是正式
環境身分，密封後以 `cf-stack env ci-key --yes` 建立。若 `.env.age` 存在但沒有
`AGE_KEY`，setup 會警告，`--deploy` 會拒絕。不要同時設定 `WORKER_SECRETS`。

Variables：

- `CLOUDFLARE_ACCOUNT_ID`
- `TF_STATE_BUCKET`

State token 只能存取指定儲存桶。
部署 token 取得 Workers Scripts Write、Account Settings Read
及所選服務權限，管理權限可能涵蓋整個帳號。

## 續接設定

已有 main 分支時，使用[正式環境協調機制](production-guard.md)
協調本機 setup 與 Deploy。修改憑證前會重新驗證租約，
選用的 push 前會釋放租約。舊專案必須先安裝 guard，不提供無保護的替代流程。

新空儲存庫須等 setup 完成後才 push。
Setup 執行中，不要手動取消或重跑 guard，也不要修改 concurrency 協定。
其他直接寫入正式環境的方式不在保護範圍內。

Gitignored 的 `.cf-stack/setup.json` 只儲存所有權、token ID／名稱
及完成資訊，不含憑證值。若需換機恢復，請私下備份；不要提交到 Git。

以原目標重跑 setup。尚未完成送達的孤立 token 會撤銷後重建；
已送達的憑證除非被撤銷、遺失或權限改變，否則會沿用。
已建立的資源會保留，不會自動刪除狀態儲存桶或資料資源。

若紀錄遺失，setup 不會直接接管同名資源。
請參考[疑難排解](troubleshooting.md)，不要為了排除錯誤而猜測所有權。

## 下一步

- 跟著[部署與加密 secrets](tutorial.md)完成正式環境操作。
- 修改部署或輪替工作流程前，先看[正式環境協調](production-guard.md)。
- 回到[實作專案](projects.md)選擇本機 app 範例。
