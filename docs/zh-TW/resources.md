# 資源與資料庫遷移

想從頭完成本機專案，請看 [D1 筆記 API 教學](d1-project.md)。
本篇參考資料說明綁定識別、資源宣告與資料庫遷移。
各工具的管理範圍請看 [cf-stack 如何運作](how-it-works.md)。

## 程式碼綁定與實體資源名稱

| 資源           | 預設程式碼綁定 | 實體資源名稱範例       |
| -------------- | -------------- | ---------------------- |
| KV             | `env.CACHE`    | `my-service-kv-a3f82c` |
| D1             | `env.DB`       | `my-service-d1-91be07` |
| R2             | `env.FILES`    | `my-service-r2-c640ad` |
| Durable Object | `env.COUNTERS` | Worker 類別 `Counters` |

互動流程詢問的是**程式碼使用的綁定名稱**，不是實體名稱。
所有資源共用 Worker 的 `env` 命名空間，KV 與 D1 不能同時使用 `TEST`。
無效或重複的答案可在原題修正，不必重來；預設值會避開既有名稱。

新實體名稱使用 `{project-name}-{resource-type}-{6-hex-suffix}`。
後綴由隨機專案 UUID、資源類型及綁定衍生，
因此既有專案的 add 預覽與實際執行會得到相同名稱。
名稱儲存在 `resources.json`，重試或部署不會重新產生。
舊版或自訂名稱保持不變。

Durable Object 不同：`add do --binding COUNTERS` 記錄的是綁定與 Worker
類別名稱，不是 Terraform 資源。若預設 PascalCase 名稱不符，可用
`--class-name Counters` 指定。請從 Worker entrypoint 匯出該類別。
`cloudflare.config.ts` 會宣告 SQLite 儲存的 export 與綁定；
Cloudflare 隨 Worker 部署管理 namespace。`cf-stack add` 不會修改應用程式碼，
也不會替你建立類別。

可用 `add ... --name custom-name` 指定實體名稱。
六字元後綴不保證全域唯一；名稱衝突時操作會失敗，不會接管既有資源。
狀態儲存桶使用獨立且固定的 `tfstate` 命名方式。

## 資源設定

選用的 `project.template` 記錄 `worker` 或 `web-app`；未設定時視為舊版 worker。
web-app 保留 `ASSETS` 綁定。
修改此欄位不會轉換應用程式碼。

```json
{
  "$schema": "./resources.schema.json",
  "schemaVersion": 1,
  "project": {
    "name": "my-service",
    "id": "11111111-1111-4111-8111-111111111111",
    "visibility": "private"
  },
  "resources": {
    "DB": { "type": "d1", "name": "my-service-d1-91be07" },
    "CACHE": { "type": "kv", "name": "my-service-kv-a3f82c" },
    "COUNTERS": { "type": "do", "className": "Counters" }
  },
  "crons": ["*/5 * * * *"],
  "secrets": ["API_KEY"]
}
```

請保持 `project.id` 不變。Terraform 直接透過 `for_each` 讀取 JSON，
正式環境不執行產生器。Terraform 輸出 `cf_stack_bindings`，
部署腳本再寫入 gitignored 的綁定 ID，供 `cloudflare.config.ts` 使用。

`secrets` 只列出僅限伺服器的名稱，絕不含值。`add secret` 與
[環境變數流程](environment.md)會維護此欄位。名稱須為大寫，不能以
`CF_STACK_` 或 `VITE_` 開頭，也不能與綁定衝突。web 範本保留 `ASSETS`。

綁定鍵值也是 Terraform 位址，重新命名可能導致刪除及重建。
若要刻意修改邏輯名稱，請先審查 plan、私下備份 state，再執行 Terraform state move。

## 新增服務

1. 執行 `add` 或修改 resources.json。
2. 檢查 diff 並執行 `npm run check`。
3. 若新服務需要不同權限，重新執行 setup。新的部署 token
   會先送達，再撤銷舊 token。
4. Commit 並 push 到 main。

KV、D1 與 R2 是新的 Terraform 資源。Durable Object 使用 Worker 類別 export，
不由 Terraform 建立。名稱衝突時不會自動 import。
可新增自訂 `.tf` 檔案，但須自行擴充 output/config。
不要讓兩份 Terraform state 管理同一個資源。

## D1 結構變更

在 `migrations/<BINDING>/` 新增只向前套用的 `.sql` 檔案，例如：

```sql
-- migrations/DB/0001_create_items.sql
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);
```

```sh
npm run migrate:local
```

CI 在 Terraform 完成後、Worker 發佈前執行遷移。
多個資料庫各有獨立目錄與遷移紀錄。

採用 expand/contract：先新增相容的欄位或資料表，部署使用它們的程式碼，
再以後續經過審查的變更移除舊結構。不要修改已套用的遷移。

Terraform 刪除保護不能證明 SQL 安全。
遷移可能成功而 Worker 部署失敗，舊 Worker 仍須相容於新結構。
不會自動回滾。破壞性遷移前，請閱讀 Cloudflare D1 Time Travel／匯出文件並測試還原。

## 既有資源

V1 沒有自動接管或 import 介面。
進階使用者可宣告自訂資源，明確匯入此後端並擴充綁定。
請先確認是否由其他 state 管理、取得備份、執行 import/plan，
並確認沒有非預期的刪除或替換操作。
