# 快速開始

完整專案流程（含 secrets、CI 與復原）請見[完整教學](tutorial.md)。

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

互動流程提供 worker、backend（Hono）、frontend（React + Vite）
及 fullstack（React + Hono）範本。
也可明確指定，例如 `--template fullstack`。
進入點與路由說明見[專案範本](templates.md)。

可使用各指令區塊上的分頁，查看 pnpm、Yarn 或 Bun 的啟動方式。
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
npx cf auth login --use-keyring
```

完成瀏覽器授權後，直接繼續下方的 setup。
`--use-keyring` 將 cf 登入憑證存放在系統 keychain。
不會沿用既有的 Wrangler 登入。

若 setup 回報缺少建立帳號 token 的權限，
再依[Cloudflare 授權](setup.md)使用手動 Account API token 備案。
不需要在嘗試 OAuth 前先建立 token。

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

## 新增 secret

```sh
npx cf-stack env init
npx cf-stack add secret API_KEY
npx cf-stack env set API_KEY
npm run env:seal
git add .env.age .env.age.meta.json .env.recipients .env.example resources.json
```

`env init` 也會建立你的私密 age 身分，請備份。`.env` 只留在本機，
`.env.age` 是提交的密文，`VITE_*` 值則為公開。
CI 請執行 `npx cf-stack env ci-key --yes` 後重新密封。
詳見[環境變數與 secrets](environment.md)。
