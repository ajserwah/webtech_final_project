# Case Closed

An interactive detective game that teaches web development concepts through solving mysteries.

Before any task, read the [engineering handbook](https://claude.ai/artifact/WSLHDGkZgkBFpGuFoHiqw6) and the [design system](https://claude.ai/artifact/RscJaASvre9LwzzUoYLb3h), and give both to your AI tool along with the files it will touch.

## Running the project

```bash
npm install
npm run dev
```

- Game origin: http://localhost:3000 (pages, CSS, JS and later the `/api`)
- Sites origin: http://localhost:3001 (case websites, shown in an iframe)

To play the stub case in `cases/_test` locally, set `INCLUDE_TEST_CASES=1` in `.env` (off by default).

## Database

The API stores players and runs in PostgreSQL.

1. Install PostgreSQL and start it (macOS: `brew install postgresql@16 && brew services start postgresql@16`; others: https://www.postgresql.org/download/).
2. Create a database: `createdb case_closed`
3. Copy `.env.example` to `.env` and set `DATABASE_URL`, for example `DATABASE_URL=postgres://localhost:5432/case_closed` (add `user:password@` if your setup needs it).
4. Create the tables: `npm run db:setup`

`server/db/schema.sql` is safe to run again; it only creates what is missing.

To run the database tests too, create a second database (`createdb case_closed_test`), run `npm run db:setup` against it, and set `TEST_DATABASE_URL` to it when running `npm test`.

Logins are kept in the `sessions` table (`server/db/session-store.js`), so restarting the server doesn't sign anyone out. Without `DATABASE_URL` they are kept in memory instead (development only).

## Deploying

The host isn't picked yet; this works on any host that runs Node 22 with PostgreSQL.

- Set `NODE_ENV=production`. The server then refuses to start without `DATABASE_URL`, `SESSION_SECRET` and `TOKEN_SECRET`, so it never runs on a development secret. Use long random values for the secrets (for example `openssl rand -hex 32`), and keep them the same between deploys: changing `SESSION_SECRET` signs everyone out, changing `TOKEN_SECRET` changes every clue token.
- Run `npm run db:setup` once against the production database.
- In production the session cookie is `Secure`, and the game app trusts one proxy in front of it (`trust proxy` = 1), which is how most hosts serve HTTPS. Serve the game origin over HTTPS or logins won't stick.
- Set `GAME_ORIGIN` and `SITES_ORIGIN` to the two public addresses, and `PORT_GAME` / `PORT_SITES` to the ports the host gives you.
- Point the host's health check at `GET /api/health`: 200 `{ "ok": true }`, or 503 `dbUnavailable` when the database doesn't answer.

## Suspect chat

Chat is off until `AI_PROVIDER` is set in `.env`; every question then gets a 503 `chatUnavailable`, and the rest of the game works as usual.

- `AI_PROVIDER=claude` has Claude answer. It needs `AI_API_KEY` (an API key from the Claude Console, platform.claude.com, which bills that account's API credits). `AI_MODEL` picks the model; the default is `claude-sonnet-5-5`. A question costs about a quarter of a cent.
- `AI_PROVIDER=fake` answers with canned in-character lines, for building and testing without an AI account.
- `AI_DAILY_LIMIT` caps the AI calls the server makes per day (UTC), so spending can't run away. Default 300.

The prompt each suspect gets is built in `server/chat/prompt.js` from that suspect's public details and their own persona only. `npm test` never calls a real AI. Keep `AI_API_KEY` in `.env` only; never commit it.

## Fake data

Open any page with `?fake` and `web/js/lib/api.js` reads example responses from `fixtures/` instead of the server, so the frontend can be built before the endpoints exist. Name an outcome to see it: `/play.html?fake=clues.save.notEvidence`. See `fixtures/README.md`.

## Layout

| Folder | What's in it | Owner |
| --- | --- | --- |
| `server/` | Express app for both origins, API, database, case sites | Backend |
| `fixtures/` | Example API responses (the API contract) | Backend, frontend reviews |
| `web/pages/` | One HTML page per screen, served from the root (`/play.html`) | Frontend |
| `web/css/` | `tokens.css` and `components.css` copied from the design system (never edited here), plus page CSS | Frontend |
| `web/js/lib/` | `api.js`, `events.js`, `dom.js`: shared helpers | Lead |
| `web/js/pieces/` | One module per piece, each exporting `mount` | Frontend, Features |
| `cases/` | Case packages | Story & Case Designer |
| `reporter/` | Script injected into case pages | Lead |
| `docs/design-system/` | Component notes and previews from the design system, for reference | Lead |

Branch per task (`area/what`), small pull requests, one review from the folder's owner. `main` is always playable.
