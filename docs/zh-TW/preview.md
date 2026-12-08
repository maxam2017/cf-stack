# 預覽 Pull Request

新專案包含選用的 **PR Preview** 工作流程。它會在 staging Worker 底下建立
Cloudflare 原生的 `pr-<編號>` Preview。固定的 staging 網址仍保留原本部署。
Staging 可使用自己的 Cloudflare 帳號或與正式環境共用帳號；共用時也共享 Workers 額度。

## 啟用 PR Preview

1. 先[設定並至少部署一次 staging](staging.md)，並將
   `.github/workflows/preview-build.yml` 和 `.github/workflows/preview.yml` 提交到 `main`。
2. 把 GitHub **repository variable** `CF_STACK_PR_PREVIEW_ENABLED` 設為 `true`，
   啟用部署。另將 `CF_STACK_PR_PREVIEW_CLEANUP` 設為 `true`，授權清理保留的
   `pr-<編號>` Preview，並建立 `preview` 標籤。
3. 對目標為 `main`、且來源屬於同一儲存庫的可信任 PR 加上 `preview` 標籤。
   工作流程會透過 `/health` 驗證候選 SHA，並在 PR 貼上或更新網址。
   同一 PR 後續 push 使用同一個網址。

## 清理與限制

移除標籤會停止後續部署。PR 關閉、合併或改指非 `main` 分支時會移除 Preview。
暫停部署後，清理仍可繼續。**PR Preview** 工作流程每小時補查漏掉的事件，也可手動執行。
發布或清理前，工作流程會重新查詢 GitHub 上的 PR 狀態。

`pull_request` 工作流程在沒有部署憑證的情況下建置。`workflow_run` 工作流程使用
`main` 上的程式驗證候選 commit，並發布與該 commit 對應的建置產物。

第一版支援沒有受管 bindings、Cron 和應用程式 secrets 的標準 Worker 和 SSR 建置。
需要 D1 或 KV 時請使用 staging；PR Preview 不會建立或綁定這些資源。
Fork PR 只跑一般 CI。`workers.dev` 預覽網址預設公開，除非另用 Cloudflare Access 保護。
