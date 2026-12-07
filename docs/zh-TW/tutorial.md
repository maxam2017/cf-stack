# 部署與加密 secrets

本教學從空目錄開始，建立一個已部署的 Worker，內含資料庫、快取、一個僅限
伺服器的 secret，以及一個公開的建置值。也會走過隊友加入、新機器、輪替與
復原流程。

範例使用 web-app 範本；所有範本的環境流程都相同。
若尚未在本機執行過產生的專案，先完成[快速開始](getting-started.md)。

第一個專案若只想在本機執行，選擇 [JSON API](worker-project.md) 或
[SSR 網站](web-app-project.md)。本篇是正式部署路徑，會建立新專案，
不會修改其他教學的專案。

## 你會建立什麼

| 項目          | 範例名稱         | 送達位置              | 儲存方式                     |
| ------------- | ---------------- | --------------------- | ---------------------------- |
| 伺服器 secret | `API_KEY`        | Worker：`env.API_KEY` | 加密於 `.env.age`            |
| 公開值        | `VITE_APP_TITLE` | 瀏覽器 bundle         | 加密於 `.env.age`            |
| D1 資料庫     | 綁定 `DB`        | Worker：`env.DB`      | `resources.json` + Terraform |
| KV 命名空間   | 綁定 `CACHE`     | Worker：`env.CACHE`   | `resources.json` + Terraform |

瀏覽器永遠不會收到 `API_KEY`。正式環境的 Worker 不需要明文 `.env`；
CI 會用 `AGE_KEY` secret 解密 `.env.age`。

## 開始前

- Node.js 22.23+ 與 npm。
- 本機安裝 Terraform 1.10–1.x。
- Git、`gh`，以及已啟用 R2 與 workers.dev 子網域的 Cloudflare 帳號。
- 32 字元的 Cloudflare account ID。
- 可建立儲存庫與 production environment 的 GitHub 登入。

雲端步驟前先完成驗證：

```sh
gh auth login --scopes workflow
npx cf auth login --use-keyring
```

若 OAuth 無法建立 Account API token，請見[雲端設定](setup.md)。

## 步驟 1 — 建立專案

```sh
npx cf-stack create support-inbox \
  --template web-app \
  --visibility private \
  --resource d1:DB --resource kv:CACHE \
  --non-interactive --json
cd support-inbox
npm install
```

`DB` 與 `CACHE` 是程式碼綁定，不是 Cloudflare 資源名稱。實際名稱會自動產生
並保存在 `resources.json`。此指令只寫入本機檔案，不會建立雲端資源。

## 步驟 2 — 在本機執行

```sh
npm run dev
```

開啟終端印出的網址。頁面由 Worker 上的 React Router loader 渲染，
`GET /health` 會回報 project ID 與 revision。第一次執行使用模擬的 D1 與 KV
綁定，因此還不需要雲端帳號。

開發期間可讓終端持續執行；新增值之後，請重新啟動。Vite 與 `cf dev` 會從
專案根目錄讀取 `.env`。

## 步驟 3 — 決定名稱與範圍

只有兩條規則：

1. `VITE_*` 代表「可以公開放進瀏覽器 bundle」。
2. 其他大寫名稱僅限伺服器，且必須先宣告。

不要為了「在 client 比較好讀」而把伺服器值改名成 `VITE_*`。那會把它發布給
每一位訪客。

## 步驟 4 — 建立加密環境

```sh
npx cf-stack env init
npx cf-stack add secret API_KEY
npx cf-stack env set API_KEY
npx cf-stack env set VITE_APP_TITLE
```

`env init` 可離線執行且需明確啟用。它會：

- 補上 env npm scripts 與 `scripts/env.mjs`（若缺少）；
- 建立 `.env.recipients`；
- 若無私密 age 身分則建立一個；
- 印出公開的 `age1...` recipient。

`env set` 以隱藏輸入詢問值。腳本請改用管線，避免值進入 shell 歷史或行程列表：

```sh
printf '%s\n' "$API_KEY_VALUE" | npx cf-stack env set API_KEY --stdin
```

現在立刻備份身分。預設位置是：

```text
~/.config/cf-stack/age.key
```

沒有這個檔案（或還原的 `CF_STACK_AGE_KEY`），你和其他人都無法解密
`.env.age`。請放進密碼管理器，不要放進儲存庫。
可用 `CF_STACK_AGE_KEY_FILE` 指定其他路徑。

`resources.json` 的相關部分現在會宣告伺服器名稱：

```json
{
  "secrets": ["API_KEY"]
}
```

## 步驟 5 — 密封並檢查

```sh
npm run env:seal
npm run env:check
npx cf-stack env show
git status --short
```

`seal` 會把 `.env` 加密成 `.env.age`，並寫入只含名稱的中介資料；它不會修改
`.env`。`env:check` 會回報缺少或未宣告的名稱、`.env` 與 `.env.age` 的不一致、
recipient 變更，以及加上 `--built` 後在建置輸出中找到的伺服器值。
報告只含名稱，絕不含值。

`env show` 會列出每個名稱、範圍（`server` 或 `public`）、是否已宣告、
本機是否存在，以及是否已密封。

繼續之前請確認：

- `.env` 已被忽略；
- `.env.age`、`.env.recipients` 與 `.env.age.meta.json` 存在；
- `resources.json` 含 `"secrets": ["API_KEY"]`；
- `git status` 沒有列出 `.env`。

若打算用 `setup --deploy` 建立首次 commit，現在先不要提交。若已經提交，
請在第 7 步重新密封後再提交一次。

可選：檢查正式建置是否洩漏。

```sh
npm run build
npm run env:check -- --built
```

## 步驟 6 — 預覽雲端設定

```sh
npx cf-stack setup --account <account-id> \
  --repo <your-login/support-inbox> --dry-run --json
```

閱讀預覽內容：儲存庫名稱、狀態儲存桶、權限與預計寫入的 secrets。
`--dry-run` 不會向 Cloudflare 或 GitHub 驗證，也不會變更任何東西。

## 步驟 7 — 建立雲端資源，先不部署

確認目標後執行：

```sh
npx cf-stack setup --account <account-id> \
  --repo <your-login/support-inbox> --yes
```

這會建立受管理的儲存庫、私人 Terraform 狀態儲存桶、部署憑證與 GitHub
production environment。它不會 commit 或 push。

因為 `.env.age` 已存在但還沒有 CI 身分，setup 會警告缺少 `AGE_KEY`。
這是預期行為。不要手動加入 `AGE_KEY`，也不要用 `WORKER_SECRETS` 替代。

## 步驟 8 — 加入 CI 身分

CI 沒有本機 age 金鑰。請為它建立專案專屬身分：

```sh
npx cf-stack env ci-key --repo <your-login/support-inbox> --yes
npm run env:seal
npm run env:check
```

`env ci-key` 會：

- 檢查 setup 已建立 `production` environment；
- 透過 `gh` stdin 把新的私密身分寫入 production secret `AGE_KEY`；
- 只把其公開 recipient 加入 `.env.recipients`；
- 不在磁碟留下私鑰；
- 絕不改用 repository secrets。

接著 `env:seal` 會用新的 recipient 重新加密 `.env.age`。若省略重新密封，
CI 無法解密已提交的密文。

若你已經建立 Git commit，現在把新檔案加入並提交：

```sh
git add .env.age .env.age.meta.json .env.recipients
git commit -m "Add CI age recipient"
```

## 步驟 9 — 部署

```sh
npx cf-stack setup --account <account-id> \
  --repo <your-login/support-inbox> --yes --deploy
```

`--deploy` 授權首次 commit 或 push，並等待工作流程完成。全新專案會建立首次
commit、push `main`、等待 Deploy 執行、檢查 `/health` 的 project ID 與
revision，最後把驗證過的 workers.dev 網址設為儲存庫 website。

若專案已有 commit，請先提交所有本機變更。`setup --deploy` 遇到髒工作區會
拒絕執行，不會自動提交無關的變更。

## 步驟 10 — 驗證

Setup 會印出已驗證的網址。你也可以自行檢查：

```sh
curl -sS https://support-inbox.<your-subdomain>.workers.dev/health
curl -sS https://support-inbox.<your-subdomain>.workers.dev/
```

健康回應會包含 `ok: true`、project ID 與已部署 revision。工作流程變綠還不夠；
revision 檢查才是部署成功的證明。

## 步驟 11 — 變更值

修改值、重新密封，然後 push 到 `main`：

```sh
npx cf-stack env set API_KEY
npm run env:seal
npm run env:check
git add .env.age .env.age.meta.json
git commit -m "Rotate API key"
git push
```

Deploy 工作流程會執行測試與型別檢查、plan/apply Terraform、執行資料庫遷移、
建置、用 `AGE_KEY` 解密 `.env.age`、以 mode-0600 的暫存 JSON 檔把伺服器值交給
`cf deploy`、只把 `VITE_*` 注入建置、掃描建置輸出是否洩漏伺服器值、部署，
並用推送的 revision 驗證 `/health`。暫存檔會在 `finally` 區塊刪除。

只改 `VITE_*` 也走同一條路徑。新的公開值會在下一次成功部署後出現。

## 步驟 12 — 加入隊友或新機器

隊友在新 clone 的專案中：

1. 執行 `npm install` 與 `npx cf-stack env init`。
2. `env init` 會印出他們的 `age1...` 公鑰。請他們傳給你。
3. 你執行：

   ```sh
   npx cf-stack env init --recipient age1...
   npm run env:seal
   git add .env.age .env.age.meta.json .env.recipients
   git commit -m "Add teammate age recipient"
   git push
   ```

4. 他們執行 `git pull` 與 `npm run env:unseal`。

他們現在可以解密 `.env.age`，但無法解密加入 recipient 之前的舊 commit。

你自己的第二台機器不需要新的 recipient。從密碼管理器把同一個身分檔還原到
`~/.config/cf-stack/age.key`（mode 0600），clone 儲存庫，執行
`npm run env:unseal` 即可。

`env unseal` 不會覆寫既有的 `.env`。請先移走，或明確傳入 `--force`。

## 步驟 13 — 輪替與移除

輪替供應商憑證：

```sh
npx cf-stack env set API_KEY
npm run env:seal
git add .env.age .env.age.meta.json
git commit -m "Rotate API key"
git push
```

移除名稱：

```sh
npx cf-stack env unset API_KEY
npm run env:seal
npm run env:check
```

接著移除讀取該值的程式碼，commit 並 push。移除名稱不會刪除已部署的 Worker
secret；若該值不應繼續存在，請在 Cloudflare 儀表板刪除。

移除隊友時，請從 `.env.recipients` 刪除其 `age1...` 行，執行
`npm run env:seal`，並提交這兩個檔案。對方仍保有舊密文與已知的值，
外洩的值請另行輪替。

沒有私鑰就無法復原。若所有金鑰都遺失，請建立新的 `.env`、加入其餘
recipients、密封、提交，並輪替舊檔中的所有值。

## 疑難排解

| 症狀                   | 意義                               | 處理                                                                |
| ---------------------- | ---------------------------------- | ------------------------------------------------------------------- |
| `NO_IDENTITY`          | 本機沒有私鑰                       | 還原 `age.key`，或設定 `CF_STACK_AGE_KEY` / `CF_STACK_AGE_KEY_FILE` |
| `DECRYPT_FAILED`       | 你的金鑰不是 recipient             | 請對方用你的 recipient 重新密封                                     |
| `ENV_EXISTS`           | `.env` 已存在                      | 移走它，或明確使用 `--force`                                        |
| `ENV_TRACKED`          | `.env` 已被 git 追蹤               | 先 `git rm --cached .env`，再密封                                   |
| `NO_RECIPIENTS`        | `.env.recipients` 是空的           | 執行 `npx cf-stack env init`                                        |
| `SECRET_NOT_DECLARED`  | 名稱不在 `resources.json`          | 執行 `npx cf-stack add secret NAME`                                 |
| `PUBLIC_REPOSITORY`    | 公開儲存庫防護                     | 審查曝光風險，再傳入 `--allow-public`                               |
| `NO_SEALED_ENV`        | 尚未密封就執行 `ci-key`            | 先執行 `npm run env:seal`                                           |
| `ENVIRONMENT_MISSING`  | 沒有 GitHub production environment | 先執行 `cf-stack setup`                                             |
| `ENV_CHECK_FAILED`     | 檢查發現錯誤                       | 依報告中的名稱修正                                                  |
| `ENV_UPGRADE_REQUIRED` | 專案早於 0.3.0                     | 依目前範本更新產生的腳本                                            |
| 部署無法解密           | `AGE_KEY` 缺少或不符               | 重新執行 `npx cf-stack env ci-key --yes`、重新密封、push            |
| 密封環境與宣告不符     | 改名後沒有重新密封                 | 修正宣告、執行 `npm run env:seal`、push                             |
| Worker 仍有舊 secret   | 移除只影響本機                     | 在 Cloudflare 儀表板刪除 Worker secret                              |
| 本機看不到新值         | 啟動後才修改 `.env`                | 重新啟動 `npm run dev`                                              |

若報告出現你不認得的名稱，請檢查 `.env.example` 與 `resources.json`。
不要為了除錯而印出 `.env`。

## 指令對照

| 工作                   | 指令                                                          |
| ---------------------- | ------------------------------------------------------------- |
| 準備 env 檔與身分      | `npx cf-stack env init`                                       |
| 明確建立身分           | `npx cf-stack env keygen`                                     |
| 宣告伺服器名稱         | `npx cf-stack add secret NAME`                                |
| 設定值                 | `npx cf-stack env set NAME`                                   |
| 從腳本設定值           | `printf '%s\n' "$VALUE" \| npx cf-stack env set NAME --stdin` |
| 移除名稱與宣告         | `npx cf-stack env unset NAME`                                 |
| 加密 `.env`            | `npm run env:seal`                                            |
| 還原 `.env`            | `npm run env:unseal`                                          |
| 檢查名稱、不一致與洩漏 | `npm run env:check`                                           |
| 列出名稱與範圍         | `npx cf-stack env show`                                       |
| 加入 CI 身分           | `npx cf-stack env ci-key --yes`                               |

`cf-stack env seal` 也可使用；npm script 執行的是同一個操作。公開儲存庫中，
每個會寫入密文的指令都必須明確傳入 `--allow-public`。

## 安全檢查清單

- 第一次密封前先備份私密身分。
- 絕不提交 `.env`，也不要把內容貼到 issue、聊天或日誌。
- `.env.age` 與 `.env.recipients` 必須一起提交，確保 recipients 同步。
- 伺服器值不得放進 `VITE_*` 名稱或 client 模組。
- 移除隊友或遺失金鑰後，請輪替憑證。
- 不要同時使用 `.env.age` 與 `WORKER_SECRETS`；部署會拒絕。
- `AGE_KEY` 只放在 production environment，不要放進 repository secret。
- 把 `--allow-public` 視為經審查的例外，不是預設值。

延伸閱讀：[環境變數與 secrets](environment.md)、[CLI 參考](cli.md)、
[專案範本](templates.md)、[安全與費用](security.md)。
