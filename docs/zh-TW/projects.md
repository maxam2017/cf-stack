# 選擇實作專案

依照想做出的成果選擇專案。每個本機專案都從新目錄開始，包含程式碼、
操作指令與驗證方式，不必依序完成。

第一次使用 cf-stack，先看[快速開始](getting-started.md)。
想了解產生的檔案各自負責什麼，請看 [cf-stack 如何運作](how-it-works.md)。

## 從範本開始

| 專案                           | 做出的成果                                  | 學習內容                                     | 需要雲端帳號？ |
| ------------------------------ | ------------------------------------------- | -------------------------------------------- | -------------- |
| [JSON API](worker-project.md)  | 有自訂 JSON endpoint 的 Hono API            | Worker 路由、本機開發與檢查                  | 不需要         |
| [SSR 網站](web-app-project.md) | 有伺服器資料與 API 路由的 React Router 頁面 | 伺服器端渲染、resource routes 與正式版本預覽 | 不需要         |

不需要瀏覽器介面的服務，選 JSON API。需要同源頁面與 API，選 SSR 網站。
這是兩種支援的[專案範本](templates.md)，不是同一個 app 的不同部署模式。

## 加入資料儲存或快取

| 專案                          | 做出的成果                                 | 學習內容                   | 需要雲端帳號？ |
| ----------------------------- | ------------------------------------------ | -------------------------- | -------------- |
| [D1 筆記 API](d1-project.md)  | 能儲存與列出筆記的 API                     | SQL 遷移、綁定與本機 D1    | 不需要         |
| [HTTP 回應快取](cache-api.md) | 能觀察快取命中與未命中的公開 JSON endpoint | 快取鍵、到期與本機快取行為 | 不需要         |

D1 保存正式資料；Cache API 保存可丟棄的 HTTP 回應。
Cache API 是應用程式碼，不是透過 cf-stack 新增的資源。

[資源參考](resources.md)也涵蓋 KV、R2、Durable Object 綁定與 Cron 設定。
這些功能目前還沒有獨立的專案教學。Durable Object 綁定仍需要自行 export
應用程式類別，`add do` 不會替你產生類別。

## 將專案部署到正式環境

[部署與加密 secrets 教學](tutorial.md)會建立另一個 web-app 專案，
帶你設定伺服器 secrets 與公開值、預覽雲端設定、透過 GitHub Actions 部署，
並練習復原。

這篇需要 Cloudflare 與 GitHub 權限。完成本機教學不代表授權建立雲端資源或部署。

如果已經有完成的 app，直接閱讀[雲端設定](setup.md)，不必再建立新專案。
授權 setup 前，先閱讀[安全與費用](security.md)。

## 查找特定問題

- [選擇專案範本](templates.md)。
- [管理環境變數與 secrets](environment.md)。
- [查閱 CLI 指令](cli.md)。
- [宣告資源或變更 D1 schema](resources.md)。
- [處理操作失敗](troubleshooting.md)。

完成專案中的驗證步驟後，回到本頁選另一個專案，或繼續設定雲端部署。
