# 快速開始

建立 Worker，並在你的電腦上取得 JSON 回應。
這個本機範例不需要 Cloudflare 帳號、GitHub 帳號或 Terraform。
若要製作較完整的應用程式，請先[選擇專案教學](projects.md)。

## 環境需求

使用 macOS 或 Linux，並安裝 npm 與 Git。
Node.js 請使用 22.x 系列的 22.23 以上版本，或 24.22 以上版本。
建議使用受支援的 LTS 版本。套件宣告的版本範圍是 `^22.23.0 || >=24.22.0`。

## 建立專案

在存放專案的目錄執行：

```sh
npx cf-stack create my-service --template worker --non-interactive
cd my-service
npm install
```

指令建立 `my-service`，內含 Hono API 與本機開發腳本。
`--non-interactive` 略過雲端設定提示，不會建立雲端資源或 GitHub 儲存庫。

指令分頁也提供 pnpm、支援 `dlx` 的現代 Yarn 與 Bun 啟動方式。
無論使用哪個啟動方式，產生的專案內都請執行 `npm install`。
Setup 與 CI 需要產生的 `package-lock.json`。

## 啟動 Worker

```sh
npm run dev
```

保持終端機執行。開啟開發伺服器印出的本機網址，再造訪 `/api/hello`。
你應該會收到：

```json
{ "message": "Hello from Hono." }
```

造訪 `/health`，確認 JSON 包含 `ok: true`、`projectId` 與 `revision`。
本機 revision 是開發用資訊，不代表正式環境已部署。

## 修改回應

在 `src/app.ts` 中，將 `Hello from Hono.` 改為 `Hello from my service.`。
儲存檔案，再次請求 `/api/hello`。回應會包含新的訊息。

在 `test/worker.test.mjs` 中，也將預期的 `message` 從 `Hello from Hono.`
改為 `Hello from my service.`。這個測試會檢查剛修改的回應。

按 Ctrl+C 停止開發伺服器，再驗證專案：

```sh
npm run check
```

指令會執行測試、TypeScript 檢查與正式環境建置。
你現在已有可在本機執行的 Worker，建置時不需要安裝 cf-stack。

## 選用的雲端設定

你可以停在這裡，繼續本機開發。
準備部署正式環境時，請依[雲端設定](setup.md)安裝 Terraform `>=1.10, <2`，
並確認帳號、權限與費用條件。
你需要個人 GitHub 帳號，以及已啟用 R2 並設定 workers.dev 子網域的 Cloudflare 帳號。

在產生的專案內驗證身分：

```sh
gh auth login --scopes workflow
npx cf auth login --use-keyring
```

完成瀏覽器授權。`--use-keyring` 將 cf 登入憑證存放在系統 keychain，
不會沿用既有的 Wrangler 登入。
若 setup 回報缺少建立帳號 token 的權限，
請使用[手動 Account API token 備案](setup.md)。
先嘗試 OAuth，不需要事先手動建立 token。

預覽指定的帳號與儲存庫，不存取雲端或修改資源：

```sh
npx cf-stack setup --account <32-hex-account-id> \
	--repo <your-login/my-service> --dry-run --json
```

預覽不會驗證雲端權限。請先閱讀[雲端設定](setup.md)，
再用 `--yes` 授權雲端變更。
只有在你也要授權首次 commit、push 與部署驗證時，才加上 `--deploy`。

## 下一步

- 製作 [Worker API](worker-project.md)、[網頁應用程式](web-app-project.md)或 [D1 API](d1-project.md)。
- 閱讀[運作方式](how-it-works.md)，了解各工具的管理範圍。
- 需要正式環境時，繼續[進階部署與 secrets 教學](tutorial.md)。
