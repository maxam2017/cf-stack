# 建立 D1 筆記 API

建立一個 Hono 筆記 API，把文字內容存入本機 D1 資料庫。
你會建立專案、套用 SQL 遷移，再透過 HTTP 讀回筆記。
本教學不需要 Cloudflare 帳號、GitHub 帳號、Terraform 或雲端憑證。

## 開始前

- 安裝 Node.js 22 LTS 的 22.23+ 版本，或受支援的更新 LTS，以及 npm。
- 安裝 Git。
- 準備終端機、文字編輯器與 `curl`。
- 從尚未包含 `notes-api` 的目錄開始。

本教學使用 `worker` 範本。專案產生後可獨立執行，不需要安裝 cf-stack。
以下所有資料庫指令都只操作本機儲存空間。

## 1. 建立專案

執行互動式精靈：

```sh
npx cf-stack create
```

依照下表回答：

| 提示                                                           | 回答                            |
| -------------------------------------------------------------- | ------------------------------- |
| Project name?                                                  | `notes-api`                     |
| Project template?                                              | `worker`                        |
| GitHub repository visibility?                                  | `Private`                       |
| Which resources do you need?                                   | 用空白鍵只選取 `D1`，再按 Enter |
| D1 binding in your code                                        | `DB`                            |
| Install project dependencies?                                  | Yes                             |
| Set up Cloudflare/GitHub and perform the first deployment now? | **No**                          |

精靈會建立本機檔案。選擇儲存庫可見性不會建立 GitHub 儲存庫。
拒絕 setup 後，不會佈建雲端資源或部署。

進入產生的目錄：

```sh
cd notes-api
```

若你先前拒絕安裝相依套件，現在請執行 `npm install`。

開啟 `resources.json`。`resources` 裡應有類似以下內容：

```json
{
  "DB": {
    "type": "d1",
    "name": "notes-api-d1-<generated suffix>"
  }
}
```

`DB` 是程式碼透過 `c.env.DB` 使用的綁定名稱。
請保留產生的實體名稱與專案 ID。精靈也會建立 `migrations/DB/`。
你不需要使用 `cf d1 create` 建立資料庫。

## 2. 建立筆記資料表

建立 `migrations/DB/0001_create_messages.sql`，填入以下 SQL：

```sql
CREATE TABLE messages (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 280)
);
```

套用遷移：

```sh
npm run migrate:local
```

指令應顯示 `0001_create_messages.sql` 已套用。
產生的腳本會從 `resources.json` 讀取每個 D1 綁定，
並使用 `--local` 與對應的 `migrations/<BINDING>` 目錄執行
`cf d1 migrations apply`。
遷移與開發伺服器使用相同的本機資料庫 ID。

再次執行：

```sh
npm run migrate:local
```

這次應沒有待套用的遷移。不要修改已套用的 SQL 檔案。
日後要調整結構時，請新增下一個編號的 SQL 檔案。

## 3. 加入筆記路由

開啟 `src/app.ts`。保留既有的 `/health` 與 `/api/hello` 路由。
在 `app.onError(...)` 前面插入以下程式碼：

```ts
app.get("/api/notes", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, message FROM messages ORDER BY id DESC LIMIT 20",
  ).all<{ id: number; message: string }>();
  return c.json({ messages: results });
});

app.post("/api/notes", async (c) => {
  const body: unknown = await c.req.json().catch(() => null);
  if (
    typeof body !== "object" ||
    body === null ||
    !("message" in body) ||
    typeof body.message !== "string"
  ) {
    return c.json({ error: "Send a JSON object with a message string." }, 400);
  }

  const message = body.message.trim();
  if (message.length < 1 || message.length > 280) {
    return c.json({ error: "Message must contain 1 to 280 characters." }, 400);
  }

  await c.env.DB.prepare("INSERT INTO messages (message) VALUES (?)").bind(message).run();
  return c.json({ saved: true }, 201);
});
```

POST 路由接受 JSON 的 `message`，移除首尾空白，並拒絕空白或過長的筆記。
SQL 參數會把筆記當成資料，而不是 SQL。
GET 路由會回傳最新的 20 則筆記。

保留 `src/index.ts` 不變。產生的 `Env` 型別已包含 `DB: D1Database`。
不要修改產生的型別，也不要新增另一份資料庫設定。

## 4. 在本機執行 API

啟動開發伺服器：

```sh
npm run dev
```

在同一個專案目錄開啟第二個終端機。使用伺服器顯示的本機網址。
以下範例使用 `http://localhost:5173`。
若伺服器顯示不同連接埠，請替換每個指令中的 `5173`。

讀取空的筆記清單：

```sh
curl -i http://localhost:5173/api/notes
```

你應收到 HTTP `200` 與以下內容：

```json
{ "messages": [] }
```

儲存一則筆記：

```sh
curl -i http://localhost:5173/api/notes \
	-H 'Content-Type: application/json' \
	-d '{"message":"My first note"}'
```

你應收到 HTTP `201` 與以下內容：

```json
{ "saved": true }
```

再次讀取筆記：

```sh
curl -i http://localhost:5173/api/notes
```

全新資料庫的回應應為 HTTP `200`，內容如下：

```json
{
  "messages": [{ "id": 1, "message": "My first note" }]
}
```

傳送一則無效筆記：

```sh
curl -i http://localhost:5173/api/notes \
	-H 'Content-Type: application/json' \
	-d '{"message":"   "}'
```

你應收到 HTTP `400` 與以下內容：

```json
{ "error": "Message must contain 1 to 280 characters." }
```

用 Ctrl+C 停止伺服器。再次執行 `npm run dev`，然後重送 GET 請求。
筆記應仍保留在本機資料庫。
部署時，本機資料不會變成正式環境資料。

## 5. 檢查專案

停止伺服器，再執行：

```sh
npm run check
```

產生的測試、TypeScript 檢查與正式環境建置應全部通過。
產生的測試涵蓋範本原有的路由。
上面的 HTTP 請求則驗證新路由與本機 D1 資料庫。

若請求因缺少資料表而回傳 `Internal server error`，
請停止伺服器，並在此專案目錄執行 `npm run migrate:local`。
重新啟動伺服器，再送出請求。

## 下一步

你已完成可保留筆記且具備輸入驗證的本機筆記 API。
API 尚未提供身分驗證或請求頻率限制。
公開寫入端點前，請先加入這些保護。

- 決定佈建與部署時，請依照[雲端設定](setup.md)操作。
  CI 會先套用 SQL 遷移，再發布 Worker。
- 調整資料庫結構前，先閱讀[資源與遷移](resources.md)。
- 到[專案教學](projects.md)選擇另一個教學。
