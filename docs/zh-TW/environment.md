# 環境變數與 secrets

產生的專案把本機值與可提交的密文放在同一套流程中。CLI 不接受以旗標傳入值。
完整步驟請見[完整教學](tutorial.md)。

## 兩種值

| 種類     | 名稱                 | 送達位置                | 儲存              |
| -------- | -------------------- | ----------------------- | ----------------- |
| 公開     | `VITE_*`             | 建置時寫入瀏覽器 bundle | 加密於 `.env.age` |
| 僅伺服器 | `API_KEY` 等大寫名稱 | Worker 的 `env.API_KEY` | 加密於 `.env.age` |

只有 `VITE_*` 會進入瀏覽器。請勿把伺服器專用值放進 `VITE_*` 名稱。
Hono 使用 `c.env.API_KEY`；React Router loader 使用
`context.get(cloudflareContext).env.API_KEY`。由於明文
`.env` 只留在本機，`VITE_*` 在儲存庫中也同樣以密文保存。

## 檔案

| 檔案                         | 用途                           | Git      |
| ---------------------------- | ------------------------------ | -------- |
| `.env`                       | 工作用值                       | 忽略     |
| `.env.example`               | 名稱與說明                     | 提交     |
| `.env.recipients`            | age 公鑰（非機密）             | 提交     |
| `.env.age`                   | ASCII armor 加密值             | 提交     |
| `.env.age.meta.json`         | 名稱、recipient 雜湊、密封時間 | 提交     |
| `~/.config/cf-stack/age.key` | 你的私密身分                   | 絕不提交 |
| `resources.json`             | `secrets` 列出伺服器名稱       | 提交     |

`.env` 中的鍵名不是機密，提交的中介資料也絕不含值。可用
`CF_STACK_AGE_KEY_FILE` 指定其他身分檔路徑。

## 初次設定

```sh
npm install
cf-stack env init
cf-stack add secret API_KEY
cf-stack env set API_KEY
cf-stack env set VITE_APP_TITLE
npm run env:seal
```

`env init` 會建立 env 檔與 npm scripts，若無私密身分則產生 age 身分，並記錄其
公鑰 recipient。既有身分會重複使用，不會被覆蓋。請備份到密碼管理器。

`env set` 使用隱藏輸入。腳本或 CI 請改用管線，避免值出現在 shell 歷史或行程列表：

```sh
printf '%s\n' "$API_KEY_VALUE" | cf-stack env set API_KEY --stdin
```

伺服器名稱必須先以 `cf-stack add secret NAME` 宣告；宣告會更新
`resources.json`、`src/env.d.ts` 與本機綁定。

一起提交：

```sh
git add .env.age .env.age.meta.json .env.recipients .env.example resources.json
```

絕不提交 `.env`。若 `.env` 已被 git 追蹤，密封會拒絕執行。

## 日常開發

```sh
npm run env:unseal   # 從 .env.age 還原 .env
npm run dev
```

`npm run env:check` 會回報缺少或未宣告的名稱、`.env` 與 `.env.age` 的差異、
recipient 變更，以及建置輸出中的伺服器值。報告只含名稱。
`npm run env:show` 列出名稱、範圍與是否存在。

## 新增隊友或新機器

1. 對方執行 `cf-stack env init`，把印出的 `age1...` 公鑰傳給你。
2. 你執行 `cf-stack env init --recipient age1...` 加入。
3. 執行 `npm run env:seal`，連同 `.env.recipients` 提交 `.env.age`。
4. 對方執行 `npm run env:unseal`。

沒有 recipient 私鑰的機器無法解密 `.env.age`。

## CI 部署

CI 沒有 `.env`。把專案專屬身分存成正式環境 secret `AGE_KEY`：

```sh
cf-stack env ci-key --yes
npm run env:seal
git add .env.age .env.recipients
```

`env ci-key` 會產生身分、加入 recipient，並透過 `gh` stdin 把私鑰寫入 GitHub；
本機不保留該金鑰。它需要已密封的環境、既有的 setup 產生之 production
environment、儲存庫存取權與明確的 `--yes`，且絕不改用 repository secrets。

部署時 runner 會解密 `.env.age`，以 mode-0600 的 JSON 檔把伺服器值交給
`cf deploy`，只把 `VITE_*` 暴露給建置，掃描建置輸出是否洩漏伺服器值，並在
`finally` 刪除暫存檔。

若 `.env.age` 存在但沒有 `AGE_KEY`，`setup` 會警告，`setup --deploy` 會拒絕；
部署會在 Terraform 之前失敗。不要同時設定 `WORKER_SECRETS`；混用兩種來源是
強制錯誤。沒有 `.env.age` 時，舊的 `WORKER_SECRETS` JSON 路徑仍可使用。

## 輪替與移除

```sh
cf-stack env set API_KEY
npm run env:seal
git add .env.age .env.age.meta.json
```

`cf-stack env unset API_KEY` 會移除值與 `resources.json` 宣告；部署前請先移除
讀取該值的程式碼。重新密封不會自動輪替值，需要時請一併輪替供應商憑證。
移除本機名稱不會刪除已部署的 Worker secret；若該值不應繼續存在，請在
Cloudflare 儀表板刪除。

要移除 recipient，請從 `.env.recipients` 刪除其 `age1...` 行，執行
`npm run env:seal` 並提交。對方仍保有舊密文與已知的值；外洩的值請另行輪替。

## 遺失金鑰或公開儲存庫

沒有私鑰就無法復原。請建立新的 `.env`、加入其餘 recipients、密封、提交，並
輪替舊檔中的所有值。

`env init`、`env seal` 與 `env ci-key` 預設拒絕公開儲存庫，除非傳入
`--allow-public`。密文雖已加密，但任何人仍可讀取 recipients、鍵名、中介資料與
舊提交版本。審查後，請對每個需要的指令分別傳入此旗標。

## 升級舊專案

此流程需要 0.3.0 內附的產生腳本。較舊版本建立的專案，必須先依目前範本更新
`scripts/manifest.mjs`、`scripts/types.mjs`、`scripts/deploy.mjs`、
`cloudflare.config.ts` 與部署工作流程，才能宣告伺服器 secrets。
CLI 會拒絕 `add secret` 與 `env ci-key`，避免寫入舊專案無法讀取的檔案。
僅使用 `VITE_*` 時，執行 `env init` 後仍可運作。

## 安全規則

- 值只能透過隱藏提示或 `--stdin` 傳入。
- JSON 輸出、錯誤與報告只含名稱與檔案路徑，不含值。
- `.env` 為 mode 0600，且必須保持忽略。
- 管理的環境檔、example、recipient 與 age 身分檔必須是單一連結的一般檔案。
  Symlink／hardlink／非一般檔案回傳 `UNSAFE_PATH`，`--force` 不能略過安全檢查。
- 寫入使用私密暫存檔原子替換目錄項目。目錄須可信任且沒有同時進行的不可信寫入，
  路徑式 API 不是同權限使用者的檔案系統沙箱。
- 部署會拒絕缺少或未宣告的伺服器名稱。
- 伺服器值出現在建置輸出時，洩漏防護會使部署失敗。
- `.env.age` 與 `.env.recipients` 必須一起提交，確保 recipients 同步。

本次強化前產生的專案，請使用目前 CLI 產生本機參考專案，審查並一起更新
`scripts/env.mjs` 與 `scripts/deploy.mjs`。部署腳本會使用環境模組的憑證過濾函式。
不要重新產生應用程式、覆寫自訂 Terraform，或改寫 `.env`、`.env.age`、
recipients 與身分檔。Action pin 變更請另依
[正式環境協調機制](production-guard.md#更新舊版產生的專案)審查升級。

延伸閱讀：[安全與費用](security.md)、[雲端設定](setup.md)、[CLI 參考](cli.md)、
[部署與加密 secrets](tutorial.md)、[選擇實作專案](projects.md)。
