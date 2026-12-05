# 部署停止：破壞性變更

`DESTRUCTIVE_CHANGE` 表示 Terraform plan 包含刪除，
包括兩種替換順序（`delete → create` 或 `create → delete`）。

儲存的 plan **未套用**，這次嘗試**未發佈 Worker**。
但後端初始化、鎖定及先前部署可能已存在；這不代表交易式回滾。

## 非預期的刪除

1. 閱讀工作流程紀錄中的資源位址與 actions。
2. 比較該 commit 的資源鍵值／名稱與上一次正常版本。
3. 還原誤改；若只是邏輯位址變更，經審查後使用 Terraform state move。
4. Push 修正並檢查新 plan。

不要只為了讓 CI 通過而授權替換資源。

## 刻意刪除

1. 確認帳號、儲存庫、專案與精確 commit SHA。
2. 備份應用資料與私人 Terraform state，並測試恢復。
3. 閱讀 plan，確認接受資料遺失及停機風險。
4. 在 main 手動執行 **Deploy** 工作流程。
5. 將 `allow_destructive` 設為 true，
   並在 `confirm_project` 輸入完整專案名稱。
6. 確認工作流程使用預期 commit，再檢查資源 ID、遷移與健康檢查。

手動工作流程在固定的 checkout SHA 建立新 plan。
新變更須重新審查，不能把一次確認當成之後所有刪除的永久授權。

## 限制

此機制防止誤刪，不能防範可修改工作流程或腳本的惡意寫入者。
Terraform token 可能管理整個帳號。
SQL 遷移與 Worker 程式碼也能刪除資料，此機制不能證明它們安全。

Terraform 成功後，若遷移、建置或發佈失敗，資源可能已變更。
請使用保留的 state 向前修復，不要自動重建資料庫來處理錯誤。
