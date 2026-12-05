# 快速開始

## 環境需求

- macOS 或 Linux；Node.js **22.23+**，或受支援的較新 LTS 版本。
- Terraform **>=1.10, <2**；範本的 CI 固定使用 1.17.3。
- Git 與 GitHub CLI（`gh`），且已授權建立儲存庫及工作流程。
- Cloudflare 帳號，已啟用 R2 並設定 workers.dev 子網域。
- 具備 Account API Tokens: Edit 權限的 Account API token，
  或可建立 Account API token 的 cf OAuth 登入。
- GitHub 帳號需有建立儲存庫、environment 與 Actions secrets 的權限。
  Setup 寫入 secrets 時會檢查；不會退回使用 repository secrets，
  也不會將私人專案改為公開。

## 在本機建立專案

```sh
npx cf-stack create
```

可使用頁面上的套件管理工具切換，查看 pnpm、Yarn 或 Bun 的啟動方式。
Yarn 範例使用現代版本的 `yarn dlx`，不適用 Yarn Classic。
產生的專案仍須執行 `npm install`，因為 setup 與 CI 依賴 `package-lock.json`。
切換不會改寫 npm 安裝或 registry 管理指令。

也可提供參數，以非互動模式建立：

```sh
npx cf-stack create my-service \
  --visibility private \
  --resource d1:DB --resource kv:CACHE \
  --non-interactive --json
cd my-service
npm install
npm run dev
```

從原始碼執行時，可使用 `node /path/to/cf-stack/bin/cf-stack.js` 或 `npm link`。

## 本機驗證身分

在產生的專案內執行：

```sh
gh auth login --scopes workflow

# 建議使用具備 Account API Tokens: Edit 的 Account API token
export CF_STACK_BOOTSTRAP_TOKEN=...
```

cf OAuth 不一定支援建立 Account API token。
可在 **Manage account → Account API tokens** 建立初始設定用的 token，
授予 Account API Tokens: Edit、Account Settings Read 及所選 Worker/KV/D1/R2
需要的權限。也可使用 `CLOUDFLARE_API_TOKEN` 作為備用環境變數。
此 token 只供本機 setup 使用，不會儲存或上傳。不再需要輪替憑證時，請撤銷它。

若使用 `npx cf auth login --use-keyring`，
須確認 `cf auth whoami --json` 包含 `account_api_tokens:create`。
Setup 建立的 token 不能超過初始憑證的權限；不會沿用既有的 Wrangler 登入。

## 預覽並執行設定

```sh
npx cf-stack setup --account <32-hex-account-id> \
  --repo <your-login/my-service> --dry-run --json

npx cf-stack setup --account <32-hex-account-id> \
  --repo <your-login/my-service> --yes --deploy
```

`--yes` 授權畫面列出的雲端設定操作。
`--deploy` 另外授權首次 commit/push，並等待部署驗證完成。

已有 commit 的專案若有未提交變更，setup 不會自動提交。
使用 `--deploy` 前，請先自行檢查並提交。

## 新增資源

```sh
npx cf-stack add r2 --binding FILES
git diff
npm run check
```

新增服務類型後，須先重新執行 setup 更新部署 token，再 push。
完成設定後，push 到 main 會自動部署。
