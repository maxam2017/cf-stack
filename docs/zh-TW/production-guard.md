# 正式環境設定協調

只檢查「目前沒有部署」並不足夠，檢查後可能立刻有 push 觸發部署。
因此，已有 main 分支的專案會用共用的 GitHub Actions 互斥機制協調 setup 與部署。

## 協定

`deploy.yml` 與 `setup-guard.yml` 都必須在工作流程層級設定：

```yaml
concurrency:
  group: production
  queue: max
  cancel-in-progress: false
```

`queue: max` 允許最多 100 次執行排隊，而非取代先前等待中的執行。
兩個工作流程都必須設定。佇列滿時，GitHub 可能取消額外執行；
不保證嚴格依 dispatch 時間排序。

1. Setup 在固定的 main SHA 驗證已提交的工作流程協定、guard 腳本及專案識別。
2. 記錄唯一的租約 nonce，再 dispatch **Setup guard**。
3. 等待相符的 run/attempt 進入經驗證的 holding 步驟，
   而不只是 queued 或 in-progress 狀態。
4. 每次建立、上傳或撤銷憑證、執行 R2 鎖定探測，或更新變數前，
   都重新確認 holding 步驟與剩餘安全時間。
5. 只取消由此 nonce 識別的 guard，並等取消完成後，
   才進行選用的首次 commit/push/部署。

Deploy 取得同一 concurrency group 後，才解析 production environment。
既有部署會先完成，guard 才進入；修改憑證期間，新部署會等待。

Guard 只有 Contents read 權限，不進入 production environment、
不讀 Cloudflare secrets，也不呼叫雲端 API。

## 費用與時間限制

Guard 使用 GitHub-hosted runner，會消耗 Actions 分鐘數，私人儲存庫亦同。
不會啟用訂閱或升級方案。

Holding 腳本在 25 分鐘後結束，執行中的 job 有 30 分鐘逾時。
本機 CLI 使用較短的 15 分鐘視窗，剩餘不到三分鐘時停止發起憑證修改。

**排隊中的執行尚未受到 running-job 逾時限制。**
CLI 等待時若當掉，可能留下 queued guard。
請在同一台機器續接，或確認原 setup 已停止後檢查並取消屬於它的執行。
不要假設 guard 在 dispatch 後 25 分鐘一定會消失。

## 空儲存庫初始設定

新儲存庫沒有可 dispatch 的已提交工作流程。
Setup 只有在 Contents 存取確認沒有分支，且沒有使用中的 main 執行時，
才允許初始設定。Main ref 不存在或因權限被遮蔽，不足以證明儲存庫為空。

在受保護寫入前會再次檢查。若 main 出現，setup 會停止，不會無保護地繼續。
請先完成 setup 再首次 push，或使用只在 setup 完成後才 push 的 `setup --deploy`。

## 更新舊版產生的專案

缺少或修改過的協定會回傳 `PRODUCTION_GUARD_REQUIRED`；
`--yes` 不能略過。

1. 使用相同 CLI 版本產生本機參考專案，不需安裝依賴或設定雲端：

   ```sh
   cf-stack create guard-reference --non-interactive --json
   ```

2. 檢查並將 `.github/workflows/setup-guard.yml` 與
   `scripts/setup-guard.mjs` 加到既有專案。
3. 將既有 Deploy 的 concurrency 區塊更新為上例，保留其他部署程式碼。
4. 審查並只提交這些協調變更到 main，等待目前部署完成。
5. 重跑 setup 修改憑證。不要自動覆寫自訂檔案，或順便提交無關的應用程式變更。

Guard 工作流程與腳本是有版本的協定，必須符合範本。
這也包含 checkout Action 的完整 commit SHA。舊 tag 型式的 guard 必須先依上方流程
升級，才能輪替憑證；setup 不會自動改寫遠端工作流程或接受未固定版本的替代協定。
CLI 解析 YAML，因此註解及排版不影響檢查；額外的權限、environment、
job、不同 checkout 來源或更動 holding 邏輯都會被拒絕。
Deploy 可保留自訂步驟，但必須保留 production environment 與共用 concurrency。

## 失敗與恢復

`cf-stack status --json` 的 `productionLease` 包含 nonce、主機／PID、
執行網址、狀態及已知的到期時間，這些都不是憑證。

- 排隊逾時只會取消這次 setup 的 guard，不會取消 Deploy。
- Guard 遺失、被重跑或接近到期時，setup 停止憑證操作。
  待處理 token 與先前完成步驟仍保留供恢復。
- 釋放失敗視為錯誤，不算 setup 成功，也不會執行首次 push。
- 可恢復同主機上確認已結束程序的 guard；
  不會自動接管仍在執行或其他主機的擁有者。
- Dispatch 結果不明時，可能須以記錄的 nonce 檢查 Actions。
  不要刪除整份 setup 紀錄，它也記錄資源與 token 所有權。

手動釋放前，先停止原本機 setup，確認 run title 為
`cf-stack setup <recorded nonce>` 且工作流程為 **Setup guard**，
再取消那一次執行。擁有者仍在修改憑證時，不要取消 guard。

## 限制

所有正式環境工作流程都必須使用此互斥機制。
直接在本機執行 Terraform／`cf deploy`、其他工作流程或 concurrency group，
以及同時修改協定，都不會被序列化。
換機時請使用最新的私人 setup 紀錄，不要從分歧的副本同時執行。

這不是跨 GitHub 與 Cloudflare 的原子交易，也不是防範儲存庫管理員的安全沙箱。
Runner 失敗、手動取消或網路結果不明時，已送出的請求可能仍在處理。
不提供自動回滾或對所有 Cloudflare API 的一致性隔離保證。
請檢查保留的進度並向前修復，不要停用 Terraform 鎖定。

實際 Actions 排序與 secret 解析時機仍需[實際環境測試](release.md)。

[GitHub concurrency 參考](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
