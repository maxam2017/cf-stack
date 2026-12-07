# Build a D1 notes API

Build a Hono notes API that saves messages in a local D1 database.
You will create a project, apply a SQL migration, and read back a message through HTTP.
You do not need a Cloudflare account, GitHub account, Terraform, or cloud credentials.

## Before you start

- Install Node.js 22.23+ on the 22 LTS line, or a supported newer LTS, and npm.
- Install Git.
- Have a terminal, a text editor, and `curl`.
- Start in a directory where `notes-api` does not exist.

This tutorial uses the `worker` template. The generated project runs independently
of cf-stack after creation. All database commands below target local storage.

## 1. Create the project

Run the interactive wizard:

```sh
npx cf-stack create
```

Use these answers:

| Prompt                                                         | Answer                                        |
| -------------------------------------------------------------- | --------------------------------------------- |
| Project name?                                                  | `notes-api`                                   |
| Project template?                                              | `worker`                                      |
| GitHub repository visibility?                                  | `Private`                                     |
| Which resources do you need?                                   | Select only `D1` with Space, then press Enter |
| D1 binding in your code                                        | `DB`                                          |
| Install project dependencies?                                  | Yes                                           |
| Set up Cloudflare/GitHub and perform the first deployment now? | **No**                                        |

The wizard creates local files. Selecting repository visibility does not create
a GitHub repository. Declining setup avoids cloud provisioning and deployment.

Enter the generated directory:

```sh
cd notes-api
```

If you declined dependency installation, run `npm install` now.

Open `resources.json`. Under `resources`, you should see an entry like this:

```json
{
  "DB": {
    "type": "d1",
    "name": "notes-api-d1-<generated suffix>"
  }
}
```

`DB` is the binding your code uses as `c.env.DB`. Keep the generated physical name
and project ID unchanged. The wizard also creates `migrations/DB/`.
You do not need to create a database with `cf d1 create`.

## 2. Create the messages table

Create `migrations/DB/0001_create_messages.sql` with this SQL:

```sql
CREATE TABLE messages (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 280)
);
```

Apply the migration:

```sh
npm run migrate:local
```

The command should report that `0001_create_messages.sql` was applied.
The generated script reads each D1 binding from `resources.json` and runs
`cf d1 migrations apply` with `--local` and its `migrations/<BINDING>` directory.
The migration and development server use the same generated local database ID.

Run the command again:

```sh
npm run migrate:local
```

There should be no pending migration. Keep applied SQL files unchanged.
For later schema changes, add a new numbered SQL file.

## 3. Add the notes routes

Open `src/app.ts`. Keep the existing `/health` and `/api/hello` routes.
Insert this code immediately before `app.onError(...)`:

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

The POST route accepts a JSON `message`, trims whitespace, and rejects empty or
oversized messages. The SQL parameter binds the message as data, not SQL.
The GET route returns the 20 newest messages.

Keep `src/index.ts` unchanged. The generated `Env` type already includes
`DB: D1Database`. Do not edit generated types or add a second database configuration.

## 4. Run the API locally

Start the development server:

```sh
npm run dev
```

Open a second terminal in the same project directory. Use the local URL printed
by the server. The examples below use `http://localhost:5173`.
If your server prints a different port, replace `5173` in each command.

Read the empty notes list:

```sh
curl -i http://localhost:5173/api/notes
```

You should receive HTTP `200` and:

```json
{ "messages": [] }
```

Save a message:

```sh
curl -i http://localhost:5173/api/notes \
	-H 'Content-Type: application/json' \
	-d '{"message":"My first note"}'
```

You should receive HTTP `201` and:

```json
{ "saved": true }
```

Read the notes again:

```sh
curl -i http://localhost:5173/api/notes
```

On a fresh database, the response is HTTP `200` with:

```json
{
  "messages": [{ "id": 1, "message": "My first note" }]
}
```

Send an invalid message:

```sh
curl -i http://localhost:5173/api/notes \
	-H 'Content-Type: application/json' \
	-d '{"message":"   "}'
```

You should receive HTTP `400` and:

```json
{ "error": "Message must contain 1 to 280 characters." }
```

Stop the server with Ctrl+C. Start `npm run dev` again, then repeat the GET request.
Your message should remain in the local database.
Local data does not become production data when you deploy.

## 5. Check the project

Stop the server, then run:

```sh
npm run check
```

The generated tests, TypeScript check, and production build should pass.
The generated tests cover the starter routes. Your HTTP requests above verify
the new routes against the local D1 database.

If a request reports `Internal server error` because the table is missing,
stop the server and run `npm run migrate:local` from this project directory.
Restart the server and repeat the request.

## Next steps

You now have a local notes API with persistent messages and input validation.
The API has no authentication or rate limit. Add those controls before you
expose a public write endpoint.

- Follow [Cloud setup](setup.md) when you choose to provision and deploy.
  CI applies the SQL migrations before it publishes the Worker.
- Read [Resources and migrations](resources.md) before you change the schema.
- Choose another tutorial from [Projects](projects.md).
