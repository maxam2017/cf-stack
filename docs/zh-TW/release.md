# 發佈檢查清單

## 0.4.0

破壞性變更：範本改為 `worker`（Hono）與 `web-app`（React Router v8 SSR）。
移除 `backend`、`frontend` 與 `fullstack`，且不提供原地轉換指令。

- `web-app` 使用 React Router framework mode、`ssr: true`、
  Cloudflare Vite plugin 的 `ssr` environment，以及
  `notFoundHandling: "none"`，讓未命中 asset 的路徑進到 Worker，而非 SPA fallback。
- `/health` 與 `/api`、`/api/*` 是 React Router resource routes，一律回傳 JSON。
  首頁使用伺服器 `loader` 驗證 SSR。
- 共用基礎設施（Terraform、workflows、scripts、`cloudflare.config.ts`、
  `package.json`）移到內部的 `templates/base` layer。
  wizard 與 `--template` 只列出 `worker` 與 `web-app`。
- `web-app` 的型別檢查會執行 `react-router typegen`；建置不帶
  `cf build --mode`，因為 CLI 對 React Router 專案不支援 mode。
- `ASSETS` 僅供 `web-app` 保留；產生的 assets 使用 `notFoundHandling: "none"`。
- 更新英文與繁體中文文件、smoke 測試及打包套件檢查為兩個範本。

## 0.3.0

- 為產生的專案加入單一環境流程：`.env` 留在本機、`.env.age` 為 age 加密密文、
  `.env.recipients` 公開，`.env.age.meta.json` 只記錄名稱。
- `resources.json` 新增經驗證的 `secrets` 清單，驅動 `src/env.d.ts`、本機
  `bindings.secret()` 綁定與部署驗證。
- 新增 `cf-stack add secret` 與 `cf-stack env init|keygen|set|unset|seal|
unseal|check|show|ci-key`；值只能透過隱藏提示或 `--stdin` 傳入。
- 產生的專案包含 `scripts/env.mjs` 與 `env:seal`、`env:unseal`、
  `env:check`、`env:show` npm scripts，並以 `age-encryption` 為
  devDependency。
- CI 以正式環境 `AGE_KEY` secret 保存專案身分，在 runner 解密 `.env.age`、
  以 mode-0600 JSON 檔傳遞伺服器值、以 `VITE_*` 建置、掃描建置洩漏並清理。
- `.env.age` 與舊版 `WORKER_SECRETS` 互斥。沒有 `AGE_KEY` 時 `setup` 警告，
  `setup --deploy` 拒絕。公開儲存庫除非明確傳入 `--allow-public`，否則拒絕。
- 新增英文與繁體中文環境變數文件。
- 0.3.0 之前產生的專案必須先更新產生的 manifest、型別、部署腳本、Cloudflare
  設定與部署工作流程，才能宣告伺服器 secrets；CLI 會拒絕寫入舊專案無法讀取的
  檔案。

## 0.2.1

- Frontend 與 fullstack 範例頁面改用文件網站主題：Inter、JetBrains Mono、
  文件配色、亮暗色模式、卡片、程式碼區塊與狀態樣式。
- 範本自行託管字型檔與 OFL 授權；範本複製會保留二進位檔，
  產生的專案仍可在未安裝 cf-stack 的環境建置。
- `src/client/main.tsx` 匯入 `src/client/style.css`；
  Vite 處理純 CSS 並為字型產生雜湊檔名。未加入 CSS 框架。
- 保留 v0.2.0 與 v0.1.0 文件快照。

## 0.2.0

- 新增 `--template worker|backend|frontend|fullstack` 及互動選擇。
- 以 `project.template` 記錄範本，schemaVersion 不變；
  沒有此欄位的舊版專案仍為有效 worker。網頁範本保留 `ASSETS`。
- 新增 Hono API、React SPA 靜態資源及同 origin 的 fullstack 路由。
- 本機 smoke test 測試四種範本、模擬 KV/D1/R2、
  Worker 重新載入、React HMR WebSocket 更新及正式建置的 SPA/API 路由。
  這些是本機 runtime 測試，不是實際雲端整合測試。
- 測試打包套件所產生的四種專案，不只測原始碼。
- 保留 v0.1.0 文件快照。

## 本機檢查

```sh
npm ci
npm run check
npm test
npm run test:template
npm run test:package
npm run docs:build
npm pack --dry-run
```

在獨立目錄產生兩種包含 KV、D1、R2 與 Cron 的範本，安裝依賴並執行 npm 檢查，
以及 Terraform `init -backend=false` 和 `validate`。也要驗證無資源的專案。

`web-app` 的 `/` 須回傳伺服器渲染的 HTML，`/health` 與 `/api/*` 保持 JSON，
未知頁面回傳 404，而不是 HTML shell。Dev 與 production preview 都要檢查。
`worker` 須保留 `/health`、未知路徑的 JSON 404 及 scheduled handler 相容性。

測試 npm tarball，不只測原始碼：
範本 `.github` 工作流程、隱藏檔、腳本、schema 及 CLI 執行檔都須包含在內。
確認 `.env.example` 與 `scripts/env.mjs` 存在，且產生的專案在未安裝 cf-stack
時仍能 seal／unseal。

## 實際環境驗證

已使用實際 Cloudflare 帳號與公開、私人 GitHub 儲存庫驗證 setup、
部署、environment secrets 與儲存庫 metadata。
Cron、遠端 D1 遷移、多用戶端後端鎖定競爭，
以及部署與憑證輪替重疊的行為仍未完成實際驗證。
本機測試使用模擬的雲端傳輸，不能取代以下檢查。

使用可丟棄且已明確授權的帳號／儲存庫／資源，
不要為了方便測試而沿用正式環境 secrets。

- 具 Account API Tokens: Edit 的初始憑證可建立所選服務權限的帳號 token。
- 儲存桶範圍的 R2 憑證可讀寫 state 與 lock 物件。
- 第二個真正的 Terraform 用戶端無法取得已被持有的後端鎖定。
- Production environment secrets、變數與 main 限制正常，
  包括 `gh` 未回傳 plan 的私人儲存庫。
- 首次部署驗證後，website 為 workers.dev URL，
  description 為 `cf-stack-<project UUID>`。
- 兩個工作流程都接受 `queue: max`，setup guard 可 dispatch、
  hold，且只取消自己 nonce 識別的執行。
- 憑證輪替期間觸發的部署與排隊的 guard 會等待，不會載入舊或替換到一半的 secrets。
- 空儲存庫初始設定途中出現 main 時會拒絕繼續。
- 產生專案的 main push 可建立 KV/D1/R2 並以 `--no-provision` 發佈。
- 帳號方案允許所需 Cron 數量（Free 每帳號五個），失敗時保留資源且可續接。
- D1 遷移套用至正確資料庫，本機與遠端 ID 不混用。
- `/health` 回傳預期專案 UUID 與完整 commit SHA。
- 儲存桶、token 或 secret 建立後失敗，可續接且不產生重複資源。
- 自動部署拒絕刪除與兩種替換順序。
- 手動確認的工作流程只允許已審查的執行。
- 測試公開 Free 與未回傳 plan 的私人儲存庫。
- 保留必要證據後，明確清理測試資源及 token。

## 發佈 npm

先確認 `cf-stack` 的所有權及名稱可用性，registry 404 不代表已保留名稱。
發佈從 **Publish** 工作流程執行，不從 PR 或本機測試執行。
可手動觸發或 push 相符的 `v<version>` tag。
工作流程會驗證 tag 與 `package.json` 一致、測試 tarball，
並跳過 registry 已有的版本。
版本 tag 也會依本文件對應章節建立 GitHub Release；已存在的 Release 不會被覆寫。

發佈使用 npm Trusted Publishing（OIDC），不使用 `NPM_TOKEN` secret。
工作流程安裝 npm 12.2.3 並要求 `id-token: write`。
新套件可先以本機 npm 登入建立 staged 版本：

```sh
npx --yes npm@12.2.3 stage publish --access public
```

Staging 會建立套件，但尚不能公開安裝。
在 npm 設定 GitHub Actions Trusted Publisher：
owner `maxam2017`、repository `cf-stack`、workflow `publish.yml`、
environment 留空，並允許直接 `npm publish`。
透過 npm 的人員 2FA 核准 staged 版本。
待審版本會占用版本號，核准前不要再以直接發佈方式發佈同一版本。
後續版本由 CI 透過 OIDC 發佈。

原始碼儲存庫與 npm 套件目前均為公開。
發佈現在要求 `--provenance`，並且同一 revision 的可重用 **Security** 工作流程
必須先通過。來源可見性或 npm 設定不支援時會阻擋發佈，
不可自動停用 provenance 或變更儲存庫可見性。
新的 Trusted Publisher 須在兩天內完成首次成功發佈。

要求發佈前，依 `security/scanners.json` 安裝固定版本工具並執行
`npm run security:check`，保留去敏感的證據、tarball 雜湊與使用者安裝的 SBOM。
另在 branch protection 要求 **Security / scan**，獨立審查 Trusted Publisher 設定；
本機測試不能證明帳號端控制或實際 provenance attestation 已成功。

套件沒有 postinstall hook，產生的專案不依賴它。

## 發佈文件

靜態建置器產生 `docs/dist`，包含英文、繁體中文及版本快照。
GitHub Pages 使用 Actions，執行 **Docs** 工作流程部署。
預設路徑為 `/cf-stack/`，其他位置可用 `DOCS_BASE` 覆寫。

文件位於 `https://maxam2017.github.io/cf-stack/`，
繁體中文版位於 `/cf-stack/zh-TW/`。
未來發佈應保留舊版本快照；儲存庫擁有者變更時，請更新套件及文件網址。
