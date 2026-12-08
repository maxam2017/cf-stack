# CLI 參考

## 共用參數

| 參數                | 說明                                         |
| ------------------- | -------------------------------------------- |
| `--directory`、`-d` | 目標專案目錄；create 使用完整的新目錄路徑    |
| `--non-interactive` | 不顯示提示；缺少必要輸入時失敗               |
| `--json`            | stdout 輸出單一 JSON 結果，並停用提示        |
| `--dry-run`         | 離線預覽；不修改本機檔案或雲端資源           |
| `--yes`、`-y`       | 核准文件所述的雲端設定，不代表同意任意刪除   |
| `--help`、`-h`      | 指令說明；可搭配 `--json` 取得機器可讀的選項 |

沒有 TTY 時不會啟動互動流程。進度訊息寫入 stderr。
Dry-run 描述預定操作，不代表已驗證雲端權限。

## create

可用 `--template worker|web-app`
選擇[專案範本](templates.md)。預設為 `worker`，互動模式會詢問。
只有建立時可選擇範本，JSON 結果及預覽會包含 `data.template`。

```sh
cf-stack create my-service --visibility private \
  --resource kv:CACHE --resource d1:DB --resource r2:FILES \
  --resource do:COUNTERS:Counter \
  --schedule "*/5 * * * *"
```

專案名稱為 3–32 字元的小寫 slug。儲存庫預設為 private。
可重複使用 `--resource type:BINDING` 與 `--schedule`；
Durable Object 可指定類別名稱，例如 `--resource do:BINDING:ClassName`。
綁定名稱為大寫識別字，`CF_STACK_*` 為保留名稱。
web-app 另保留 `ASSETS` 給靜態資源。
它們是程式碼識別字（例如 `env.DB`），所有資源類型共用同一個命名空間。

互動模式會立即檢查重複名稱，讓使用者在同一題修正。
非互動模式遇到重複宣告時回傳 `BINDING_CONFLICT`，
包含既有與要求的資源類型，以及尚未使用的建議綁定名稱。

實體資源名稱另外產生，格式為 `{project-name}-{kv|d1|r2}-{6-hex-suffix}`，
並儲存下來，不會因重試而重新產生。
後綴以專案隨機 UUID 與綁定名稱衍生，確保 add 預覽與實際結果一致。
既有資源及狀態儲存桶名稱不變。
Durable Object 沒有 Terraform 實體名稱；`className` 指向匯出的 Worker
類別，其 SQLite namespace 隨 Worker 部署生命週期管理。

`--install` 安裝專案依賴。非互動建立預設不安裝套件。
互動模式則會在產生檔案後詢問是否安裝及設定雲端資源。

若已授權雲端設定與部署，可一次執行：

```sh
cf-stack create my-service --install --setup --deploy \
  --account <id> --repo <owner/name> --yes --non-interactive --json
```

不會覆寫已存在的目標路徑。

## setup

```sh
cf-stack setup --account <id> --repo <owner/name> --dry-run --json
cf-stack setup --account <id> --repo <owner/name> --yes
cf-stack setup --yes --deploy
```

首次設定後，固定的目標資訊由本機紀錄讀取。
不允許更改帳號、儲存庫、專案識別或 visibility。

未加 `--deploy` 時不會 commit 或 push；
所選服務的權限改變時，可能輪替憑證。

`CF_STACK_BOOTSTRAP_TOKEN` 須為具有 Account API Tokens: Edit
及待配置權限的 Account API token，只傳給本機 cf 子程序。
`CLOUDFLARE_API_TOKEN` 可作為備用來源。
`cf auth login` 的 OAuth 授權須包含 `account_api_tokens:create`，
可透過 `cf auth whoami --json` 確認。不接受 Global API key。

### Staging

`cf-stack setup --staging --account <id> --dry-run` 離線預覽 staging 帳號與既有儲存庫。
通過審查後用 `--yes` 設定；`--staging` 不接受 `--deploy`。詳見 [staging](staging.md)。

## add

```sh
cf-stack add d1 --binding DB
cf-stack add kv --binding CACHE --name my-explicit-cache-name
cf-stack add r2 --binding FILES
cf-stack add do --binding COUNTERS --class-name Counter
cf-stack add cron --schedule "0 * * * *"
cf-stack add secret API_KEY
```

只修改本機檔案。相同的綁定、類型與名稱不會重複修改；衝突時失敗。
D1 會建立空的 migrations 目錄，不會自動產生資料表結構。
產生的型別會同步更新，自訂 `.tf` 檔案不受影響。
`do` 必須由 Worker entrypoint 匯出指定類別；`add` 不會修改應用程式碼。
產生的 `cf` 設定會綁定 SQLite 類別 export，不會新增 Terraform 資源。

`add secret NAME` 會在 `resources.json` 宣告僅限伺服器的值。名稱須為大寫，
不能以 `CF_STACK_` 或 `VITE_` 開頭、不能與綁定衝突，web 範本保留 `ASSETS`。
指令會更新產生的型別與本機綁定，但不會儲存任何值。

## env

完整復原與輪替流程請見[環境變數與 secrets](environment.md)；
完整專案範例請見[完整教學](tutorial.md)。

```sh
cf-stack env init [--recipient age1...] [--allow-public]
cf-stack env keygen [--dry-run]
cf-stack env set NAME [--stdin]
cf-stack env unset NAME
cf-stack env seal [--dry-run] [--allow-public]
cf-stack env unseal [--force] [--dry-run]
cf-stack env check [--built]
cf-stack env show
cf-stack env ci-key --repo owner/name [--allow-public] --yes
```

`init` 為離線且選用：建立 `.env.example`、env npm scripts 與
`.env.recipients`，若無私密 age 身分則建立一個。既有檔案與身分不會被覆蓋。
`seal` 將 `.env` 加密為 `.env.age`；`unseal` 還原 `.env`。`set` 只接受隱藏
提示或 stdin，值不會成為 CLI 旗標。`check` 以名稱回報差異、缺少/未宣告名稱
與建置洩漏。`show` 列出名稱與範圍。

`ci-key` 透過 `gh` stdin 把新的專案專屬私密身分寫入正式環境 `AGE_KEY`，加入
其 recipient，且需要 `--yes`。它需要 setup 建立的 production environment，
私鑰不會留在本機，也絕不改用 repository secrets。之後請執行
`npm run env:seal`，讓 CI recipient 能解密。

公開儲存庫除非明確傳入 `--allow-public`，否則 `init`、`seal` 與 `ci-key` 會拒絕。

## status / doctor

`status` 讀取本機的完成步驟、目標及工作流程資訊。
`doctor` 檢查本機工具，不讀取憑證或存取雲端帳號。
兩個指令都不能證明雲端身分驗證成功。

## 結束碼

| 代碼 | 說明                                   |
| ---- | -------------------------------------- |
| 0    | 成功                                   |
| 1    | 未預期的內部錯誤                       |
| 2    | 無效參數、輸入或使用者取消             |
| 3    | 綁定、所有權、目標、路徑或工作目錄衝突 |
| 4    | 缺少前置需求、驗證、權限或方案支援     |
| 5    | 外部指令、回應或部署失敗               |
| 6    | 未取得必要的明確核准，或不符合安全條件 |
| 7    | 本機操作鎖定或正式環境協調失敗         |

請以 `error.code` 判斷處理方式，不要依賴給人閱讀的訊息文字。
