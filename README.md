# Case Closed

Case Closed is a detective game you play in the browser. Each crime is hidden inside a fake website. To solve it, you use the same tools web developers use: the page source, the element inspector, the address bar and cookies. While you hunt for clues, you learn how the web works.

Play it here: https://case-closed-game.onrender.com/cases.html

The game runs on a free server that goes to sleep when nobody is using it. The first page can take up to a minute to load while it wakes up. After that it is quick.

Case Closed was built by a student team for a web technologies course.

## How you play

1. **Pick a case and a mode.** Cases open in order: close one to unlock the next. There are three modes:
   - **Story**: no clock. Take your time and ask for hints whenever you like.
   - **Timed**: a clock runs from the moment you start. Finish under the target time for bonus points. Going over never ends the case.
   - **Hard**: no Detective Toolkit. You open the case website with your browser's own developer tools, then paste each code you find into the Notebook.
2. **Read the case website.** The crime happened on a website (a student gossip board, a church site, a streaming studio). It opens inside the game, in a browser frame with its own address bar.
3. **Use the Detective Toolkit.** It lets you read the page source, inspect elements and look at cookies. Each case unlocks only the tools it needs. In some cases you can also edit the address in the address bar to find pages you weren't meant to see.
4. **Save clues to the Notebook.** When you find something suspicious, select it and save it. The game tells you if it is real evidence.
5. **Question the suspects.** Chat with each suspect and ask them what they know.
6. **Pin clues on the crime board.** Link each clue to the suspect it points to.
7. **Accuse.** Name the culprit. You need the right suspect and the right clues pinned to them.

Ama is your partner throughout. She introduces each case, reacts to what you find and gives you hints when you are stuck.

## The three cases

| Case | Difficulty | What it teaches | Tools |
| --- | --- | --- | --- |
| 1. The Leaked Secret | Easy | HTML: reading a page's source and its elements | Page source, element inspector |
| 2. The Missing Offering | Medium | URLs: how addresses and their parts lead to pages | Page source, address bar |
| 3. The Last Livestream | Hard | Cookies: what a site remembers about you | Page source, element inspector, address bar, cookies |

Each case lists its content notes before you start (for example, online harassment or theft).

## Scoring

You get a score when you close a case with the right accusation. The server works it out; the game never sends its own score.

- You start with 100 points.
- Hints: the first level of a hint is free, the second costs 5, the third and later cost 10.
- Each wrong accusation costs 10. Accusing the right suspect before you have pinned the proof costs nothing.
- Each extra clue you find that the case doesn't require adds 5.
- Timed mode only: you get 1 point for every full minute left under the target. The targets are 15 minutes (Easy), 20 (Medium) and 30 (Hard). Story and Hard runs get no time bonus.
- The score never goes below 0.

The rule lives in `server/engine/scoring.js`.

## The team

| Name | Role | What they built |
| --- | --- | --- |
| Daniel Glover | Backend | Server, database, case engine, fixtures |
| Chrishelle Wiafe | Frontend | The game's pages and pieces |
| Jeffrey Otoo | Features | Suspect chat, leaderboard, badges, live team mode |
| Naa | Story and cases | Case scripts, page text, hints, Ama's lines |
| Adwoa | QA, DevOps and team lead | Repo, deployment, tests, handbook |

## How it's built

The game has a few main parts:

- **The server** is a Node.js app built with Express. It serves the game's pages, answers the game's requests under `/api`, keeps track of logins and runs the case rules (which clues count, who is guilty, the score).
- **The database** is PostgreSQL. It stores players, their runs, the clues they saved and their logins.
- **Two addresses (origins).** The game and the case websites are served from two separate addresses. Case 3 is about cookies, so the case sites set their own cookies. Keeping them on a separate address means those cookies never mix with the game's login cookie. Locally the game runs on port 3000 and the case sites on port 3001. Online they are two separate services.
- **The frontend** is plain HTML, CSS and JavaScript, with no framework. Each screen is one HTML page, and each part of a screen (the Notebook, the crime board, the Toolkit) is its own small JavaScript module.
- **Suspect chat** is optional. When it is turned on, an AI model answers in the suspect's voice. When it is off, the rest of the game works as normal.

### Folder map

| Folder | What's in it | Owner |
| --- | --- | --- |
| `server/` | The Express app for both addresses: the API, database, case engine, case sites and suspect chat | Backend |
| `fixtures/` | Example API responses (the API contract) | Backend, frontend reviews |
| `web/pages/` | One HTML page per screen, served from the root (`/play.html`) | Frontend |
| `web/css/` | `tokens.css` and `components.css` copied from the design system (never edited here), plus page CSS | Frontend |
| `web/js/lib/` | `api.js`, `events.js`, `dom.js`: shared helpers | Lead |
| `web/js/pieces/` | One module per piece of a screen, each exporting `mount` | Frontend, Features |
| `cases/` | The cases: story, suspects, clues and the case website for each | Story and cases |
| `reporter/` | A script added to case pages so the game can see what the player does there | Lead |
| `docs/design-system/` | Component notes and previews from the design system, for reference | Lead |
| `docs/` | Also a Postman collection for trying the API | Backend |

## Working on the project

Before any task, read the [engineering handbook](https://claude.ai/artifact/WSLHDGkZgkBFpGuFoHiqw6) and the [design system](https://claude.ai/artifact/RscJaASvre9LwzzUoYLb3h), and give both to your AI tool along with the files it will touch.

Make one branch per task (`area/what`), keep pull requests small, and get one review from the folder's owner. `main` is always playable.

## Running it on your own computer

You need Node.js and PostgreSQL.

### 1. Install and start

```bash
npm install
npm run dev
```

- The game: http://localhost:3000 (pages, CSS, JavaScript and the `/api`)
- The case sites: http://localhost:3001 (case websites, shown inside the game's frame)

`npm run dev` restarts the server when you change a file. `npm start` runs it without restarting.

There is also a small test case in `cases/_test`. To play it locally, set `INCLUDE_TEST_CASES=1` in `.env`. It is off by default.

### 2. Set up the database

The API stores players and runs in PostgreSQL.

1. Install PostgreSQL and start it. On macOS: `brew install postgresql@16 && brew services start postgresql@16`. Other systems: https://www.postgresql.org/download/
2. Create a database: `createdb case_closed`
3. Copy `.env.example` to `.env` and set `DATABASE_URL`, for example `DATABASE_URL=postgres://localhost:5432/case_closed`. Add `user:password@` before the host if your setup needs it.
4. Create the tables: `npm run db:setup`

You can run `npm run db:setup` again at any time. `server/db/schema.sql` only creates what is missing.

Logins are kept in the `sessions` table (`server/db/session-store.js`), so restarting the server doesn't sign anyone out. Without `DATABASE_URL`, logins are kept in memory instead. That is for development only.

### 3. Turn on suspect chat (optional)

Chat is off until `AI_PROVIDER` is set in `.env`. While it is off, every question gets a 503 `chatUnavailable` error, and the rest of the game works as usual.

- `AI_PROVIDER=claude` has Claude answer. It needs `AI_API_KEY`, an API key from the Claude Console (platform.claude.com), which bills that account's API credits. `AI_MODEL` picks the model; the default is `claude-sonnet-5-5`. A question costs about a quarter of a cent.
- `AI_PROVIDER=fake` answers with ready-made in-character lines, for building and testing without an AI account.
- `AI_DAILY_LIMIT` caps how many AI calls the server makes per day (UTC), so spending can't run away. The default is 300.

Each suspect's prompt is built in `server/chat/prompt.js` from that suspect's public details and their own persona only. Keep `AI_API_KEY` in `.env` only, and never commit it.

### 4. Use fake data (optional)

Add `?fake` to any page address and `web/js/lib/api.js` reads example responses from `fixtures/` instead of asking the server. This lets the frontend be built before the server endpoints exist. To see a particular outcome, name it: `/play.html?fake=clues.save.notEvidence`. See `fixtures/README.md` for the full list.

## Tests

```bash
npm test
```

This runs every `*.test.js` file with Node's built-in test runner. `npm test` never calls a real AI.

To run the database tests too:

1. Create a second database: `createdb case_closed_test`
2. Run `npm run db:setup` against it (set `DATABASE_URL` to it for that one command).
3. Set `TEST_DATABASE_URL` to it when you run `npm test`, for example `TEST_DATABASE_URL=postgres://localhost:5432/case_closed_test npm test`.

## Deploying

The team deploys on Render's free plan: two web services built from this repo and one free Postgres database, all described in `render.yaml`. The game and the case sites must be on different hostnames so the case sites' cookies and the login cookie (`cc.sid`) never mix.

### Settings

`SERVE` picks what one server process runs:

- `game`: the pages, `/api`, logins, Socket.io and chat
- `sites`: the case websites (`/r/<siteKey>/...`) and `/reporter.js`
- empty or `both`: both apps, on `PORT_GAME` and `PORT_SITES`, as in local development

With a single role, the server listens on `PORT` (which Render gives each service), falling back to `PORT_GAME` or `PORT_SITES`. An unknown value stops the server.

With `NODE_ENV=production`, the server refuses to start unless its role has what it needs:

| `SERVE` | Required |
| --- | --- |
| `game` | `DATABASE_URL`, `SESSION_SECRET`, `TOKEN_SECRET`, `SITES_ORIGIN` |
| `sites` | `DATABASE_URL`, `TOKEN_SECRET`, `GAME_ORIGIN` |
| `both` | all of the above |

`GAME_ORIGIN` and `SITES_ORIGIN` take a full origin (`https://case-closed-game.onrender.com`) or a bare host (`case-closed-game.onrender.com`, which gets `https://` added).

Keep the secrets the same between deploys. Changing `SESSION_SECRET` signs everyone out. Changing `TOKEN_SECRET` changes every clue token.

In production the login cookie is `Secure`, and the game trusts one proxy in front of it (`trust proxy` = 1). That is how Render serves HTTPS.

Health checks:

- The game answers `GET /api/health` with 200 `{ "ok": true }`, or 503 `dbUnavailable` when the database doesn't answer.
- The case sites answer `GET /health` with 200 `{ "ok": true }`. This one doesn't touch the database.

### Render, step by step

1. In the Render dashboard, choose **New > Blueprint**, connect this GitHub repo and pick the branch to deploy (`main`). Render reads `render.yaml` and proposes `case-closed-game`, `case-closed-sites`, the database `case-closed-db` and the env group `case-closed-shared`.
2. Render asks for the values marked `sync: false`. Fill them in:
   - `SITES_ORIGIN` on the game: `https://case-closed-sites.onrender.com`
   - `GAME_ORIGIN` on the sites: `https://case-closed-game.onrender.com`
   - `AI_PROVIDER` (`claude`, `fake`, or empty for no chat), `AI_API_KEY` (only for `claude`), `AI_MODEL` and `AI_DAILY_LIMIT` (leave empty for the defaults). See "Turn on suspect chat" above.
3. Apply. Render generates `TOKEN_SECRET` (shared by both services through the env group) and `SESSION_SECRET`, and connects `DATABASE_URL` to the database on both services.
4. When the services are live, check the address Render shows at the top of each service page. If a name was taken, Render adds a suffix (for example `case-closed-game-a1b2.onrender.com`). Put the real addresses in `SITES_ORIGIN` and `GAME_ORIGIN` (service > Environment) and redeploy both. A wrong `GAME_ORIGIN` shows up as case pages refusing to load in the game's frame. A wrong `SITES_ORIGIN` shows up as frame links going to the wrong host.
5. Open the game's address and play a case.

The game service runs `npm run db:setup` before every start. That is safe, because `schema.sql` only creates what is missing. The sites service doesn't run it, so on the very first deploy the case pages work once the game has started once.

The database only accepts connections from the two services (`ipAllowList: []`). To use `psql` from your laptop, add your IP address under the database's Access Control.

### Free plan limits

Know these before a demo:

- A free web service goes to sleep after 15 minutes without traffic. The next visit wakes it, which takes up to about a minute. Open both the game and a case page a few minutes before presenting.
- The free database expires 30 days after it is created, and is deleted 14 days after that unless it is upgraded to a paid plan. Create it (apply the Blueprint) close to the demo, not weeks before.

### Alternative: a small VPS

If the free plan gets in the way, a paid Hetzner VPS (about €4–5 a month) works without any code change:

1. Install PostgreSQL on the same machine.
2. Set the same variables as above and run `npm run db:setup` once.
3. Run `npm start` with `SERVE` empty, so both apps run.
4. Put Caddy or nginx in front with two hostnames, one sent to `PORT_GAME` and one to `PORT_SITES`, with HTTPS on both.
