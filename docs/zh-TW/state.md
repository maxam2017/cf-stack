# Terraform 狀態

正式環境使用一個**私人 Standard R2 儲存桶**，在 `terraform init` 前建立。
應用程式的儲存桶與它分開。後端 key 為 `production.tfstate`。選用的
[staging](staging.md) 即使共用 Cloudflare 帳號也使用自己的儲存桶與憑證，後端 key 為
`staging.tfstate`。

應用程式 state 不管理自己的後端儲存桶，
因此 `terraform destroy` 不會刪除執行該操作所需的狀態儲存桶。

## 憑證

依 Cloudflare 文件，S3 access key 是 R2 帳號 token 的 ID，
secret access key 則是回傳 token 值的 SHA-256 雜湊。
Token 具有指定儲存桶的 Object Read & Write 權限。

只有對應的部署環境能取得自己的憑證。
Backend/provider 憑證來自程序環境，不放在 Terraform 變數或 HCL。
State 與二進位 plan 含敏感資訊，不要提交、公開，或上傳為一般 CI 成品。

## 鎖定

Terraform 設定 `use_lockfile = true`，
GitHub Actions 使用不取消執行中工作的 production concurrency group。

Setup 以唯一的暫時物件進行探測：
用 `If-None-Match: *` 寫入、讀取，
確認第二次條件式建立得到 HTTP 412，最後只刪除此探測 key。
不會修改真正的 state 或它的鎖定。

**此探測是必要條件，不能取代真正的雙用戶端 Terraform 鎖定測試。**
請完成[發佈檢查清單](release.md)中的實際環境測試。

不要使用 `-lock=false`。
鎖定卡住時，先確認沒有執行中的 pipeline 或本機 Terraform 程序。
核對鎖定擁有者，經明確審查後才依 Terraform 文件執行 `force-unlock`。

## 恢復與備份

- 私人 state 備份應獨立於應用儲存桶的生命週期。
- 不要假設 R2 可使用 S3 versioning 作為恢復策略。
- 不要為狀態儲存桶設定到期規則、公開存取或網域。
- 已初始化的儲存桶遺失時，setup 不會當成新服務重建；
  請先恢復儲存桶與 state。
- 移動 state、import 或刪除前，先私下備份並核對後端、帳號及儲存庫。

## 停用專案

V1 沒有自動 `remove`／`destroy` 指令。
請停用部署、審查並備份 state 與應用資料，再明確刪除服務資源及撤銷專案 token。
只有在不再需要保留 state／備份時，才刪除狀態儲存桶。
刪除 GitHub 儲存庫不會移除 Cloudflare 資源或撤銷憑證。
