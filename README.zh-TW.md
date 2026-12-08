# cf-stack

[English](README.md) · 繁體中文

[npm](https://www.npmjs.com/package/cf-stack) · [使用文件](https://maxam2017.github.io/cf-stack/zh-TW/)

用來建立 TypeScript Cloudflare Workers 專案的 CLI，
使用 Terraform 管理資源，並透過 GitHub Actions 部署。

## 範本

| 範本             | 技術組合                                          |
| ---------------- | ------------------------------------------------- |
| `worker`（預設） | Hono + TypeScript JSON API                        |
| `web-app`        | React Router v8 SSR + Vite + React，執行於 Worker |

```sh
npx cf-stack create my-app --template web-app
```

`worker` 提供 `/health` 與 Hono 路由。`web-app` 由 React Router 在 Worker 上
渲染頁面，`/health` 與 `/api/*` 則是 JSON resource routes。
使用一個 `npm run dev` 啟動本機 Worker；`web-app` 另外提供 React HMR。
詳見[範本文件](https://maxam2017.github.io/cf-stack/zh-TW/templates.html)。

## 建立專案

```sh
npx cf-stack create
```

其他套件管理工具：

```sh
pnpm dlx cf-stack create
yarn dlx cf-stack create
bunx cf-stack create
```

Yarn 範例需要支援 `dlx` 的現代版本。
產生的專案仍使用 npm 安裝依賴與執行 CI，
須執行 `npm install` 產生必要的 `package-lock.json`。

文件：[繁體中文](https://maxam2017.github.io/cf-stack/zh-TW/) ·
[English](https://maxam2017.github.io/cf-stack/)

從原始碼執行：

```sh
npm install
node bin/cf-stack.js create my-service
# 或使用 npm link，再執行 cf-stack。
```

## 產生的專案

- TypeScript Worker、`/health` 端點、本機開發及正式環境。
- 透過 `resources.json` 設定選用的 KV、D1、應用 R2、Durable Object 綁定與 Cron。
- 程式碼綁定（例如 `env.DB`）及衝突檢查。KV、D1 與 R2 實體名稱使用
  `{project}-{type}-{6-hex}` 格式並保持穩定。
- Terraform 資源配置、專案專屬的私人 R2 state 與 lockfile 後端。
- Durable Object SQLite 類別 export 隨 Worker 部署管理，不由 Terraform 建立。
- 使用固定版本的 `cf` 進行初始設定、開發與部署。
- GitHub production environment secrets，僅 main 自動部署。
- 選用 [staging](docs/zh-TW/staging.md) 與 [PR Preview](docs/zh-TW/preview.md)，在獨立 Worker 驗證改動。
- 單一 `.env` 保存本機值；公開 `VITE_*` 與僅伺服器 secrets 以 age 加密的
  `.env.age` 提交，並可用備份金鑰還原。
- 部署與憑證輪替共用會排隊的 production guard。
- D1 自動遷移、Terraform 破壞性變更檢查與 revision 健康檢查。
- 初始設定保留不含 secret 值的所有權與進度資訊，可在失敗後續接。
- 使用明確提供的 Account API token 或具所需權限的 cf OAuth。
- 開發及部署不需要安裝 cf-stack。

`create` 先產生本機檔案，再詢問是否設定雲端資源。
`add` 只修改本機檔案。`setup --yes` 授權雲端操作；
`--deploy` 另行允許首次 commit/push，並等待部署驗證完成。

## 代理程式操作

```sh
node bin/cf-stack.js --help --json
node bin/cf-stack.js create my-service --resource d1:DB \
  --non-interactive --json --dry-run
```

`--non-interactive` 停用提示，`--json` 輸出結構化結果及錯誤代碼，
`--dry-run` 預覽操作而不進行變更。
雲端設定需要明確授權，並記錄進度供重試；結果不會回傳 secret 值。
詳見[代理程式操作規範](docs/zh-TW/agents.md)。

## 開發

需要 Node 22.23+ 或受支援的較新 LTS、npm 與 Git。
產生專案的部署另需 Terraform >=1.10 <2、gh、已初始化的 Cloudflare 帳號，
以及可建立儲存庫、environment 和 Actions secrets 的 GitHub 帳號。

```sh
npm run lint
npm run format:check
npm run typecheck
npm run security:policy
# 完整掃描需安裝固定版本的 Semgrep，詳見 docs/security.md。
npm run security:check
npm test
npm run test:template
npm run test:package
npm run check
npm run docs:dev
npm run docs:build
npm pack --dry-run
```

### 程式碼維護

- ESLint 檢查 JavaScript 與 TypeScript；Prettier 統一格式。執行
  `npm run format` 套用格式，CI 的 `npm run check` 會檢查兩者。
- 所有 CLI 實作皆位於 `src/*.mts`，以 TypeScript 嚴格模式編譯至 `dist/*.mjs`。
  不再保留獨立的 `typed/` 目錄或 JavaScript 轉匯出層；`bin/cf-stack.js` 僅載入編譯後的進入點。
  請修改 TypeScript 原始碼，不要修改產生的檔案。
  `npm install`、`npm ci`、測試、檢查與打包都會自動建置。
- 執行階段測試與開發腳本匯入 `dist/`，編譯型別測試匯入 `src/`。
  npm 套件只包含編譯結果，不包含 TypeScript 原始碼。
- Manifest、CLI 結果、setup 選項與 journal、token 所有權、環境檢查報告及
  production lease 均具備型別契約，`test/types/` 的編譯測試防止契約退化。
- 產生的專案取得編譯後可獨立運作的 manifest 與環境模組，不會匯入 cf-stack。
  測試、開發工具與獨立範本腳本刻意保留 Node JavaScript；應用程式範本已使用 TypeScript。
- 註解應說明設計理由、所有權、安全限制與復原取捨，避免重述顯而易見的程式碼。
  外部 JSON 仍需執行階段驗證，型別不能取代驗證。

本機文件：http://127.0.0.1:4173/cf-stack/zh-TW/

## 正式使用前

已以實際 Cloudflare 帳號與私人 GitHub 儲存庫驗證完整 setup，
包含部署、`/health`、environment secrets 與儲存庫 metadata。
Cron、遠端 D1 遷移與多用戶端 R2 後端鎖定競爭仍需實際環境驗證，
本機模擬測試不能取代這些檢查。詳見[發佈檢查清單](docs/zh-TW/release.md)。

部署 token 可能影響帳號內其他專案。R2 免費額度不是費用上限。
Setup 不會啟用計費或更改方案。
不要停用鎖定、公開 state 或自動刪除資料來處理失敗。

[快速開始](docs/zh-TW/getting-started.md) · [實作專案](docs/zh-TW/projects.md) ·
[部署與加密 secrets](docs/zh-TW/tutorial.md) ·
[CLI](docs/zh-TW/cli.md) · [安全](docs/zh-TW/security.md) ·
[疑難排解](docs/zh-TW/troubleshooting.md)
