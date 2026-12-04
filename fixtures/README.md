# Fixtures

Example API responses. The frontend uses them as fake data until each real
endpoint exists (open any page with `?fake`); the backend's tests check that
real responses have exactly the same keys.

- One file per outcome: `area.action.outcome.json`. The success case is `.ok`.
- Every success and every error an endpoint can return gets its own file.
  Errors are `{ "error": { "code", "message" } }`.
- Values are realistic Case 1 data.
- Changing a fixture is a contract change: it needs a review from both the
  frontend and backend owners.

The `area.action` part of each name is set per endpoint in `web/js/lib/api.js`.

## Shared errors

Any call can return these, so they don't get a file per endpoint. Same
`{ "error": { "code", "message" } }` shape.

| Code        | Status | When                                              |
|-------------|--------|---------------------------------------------------|
| `signedOut` | 401    | No valid session cookie.                          |
| `noRun`     | 404    | The run doesn't exist or isn't this player's.     |
| `badBody`   | 400    | The request body is missing fields or malformed.  |
| `runClosed` | 409    | The run is closed (solved). Any call that changes a run: clues, links, hints, accusation, chat. |
| `notFound`  | 404    | Anything else that doesn't exist (case, page).    |
| `server`    | 500    | Something broke on our side.                      |

## Endpoint-specific statuses

- `links.put.clueNotFound`, `links.put.noSuspect`: 422.
- `clues.save.rateLimited`: 429.
- `hints.next.noMoreHints`: 409.
- `source.get.noPage`: 404.
- `source.byPath.ok`: 200, same shape as `source.get.ok`. `source.byPath.noPage`: 404.
  `source.byPath.*` is `GET /runs/:runId/source?path=<address>`, see below.
- `cookies.byPath.ok`: 200. `cookies.byPath.noPage`: 404. `cookies.byPath.*` is
  `GET /runs/:runId/cookies?path=<address>`, see "Cookie jar" below.
- `accusation.make.wrong`: `line` may now differ per wrong suspect (the case
  decides); the shape is unchanged.
- `accusation.make.noSuspect`: 422.
- `accusation.make.ok`, `.noProof`, `.wrong`: all 200. Only `ok` (`result: "correct"`)
  has `score` and `lessonCard`, and it closes the run.
- `cases.get.locked`: 403 `locked`. Also returned by `POST /cases/:caseId/runs`
  for a locked case.
- `noCase`: 404 from `GET /cases/:caseId` and `POST /cases/:caseId/runs` for an
  unknown case id (see `runs.create.noCase`).

## Suspect chat (contract change, needs frontend and backend review)

`POST /runs/:runId/chat`, body `{ suspectId, message }`. `message` is a
non-empty string of at most 500 characters (longer is the shared `badBody`).

- `chat.send.ok`: 200, `{ reply, messagesLeft }`. `reply` is plain text from
  the suspect; put it on the page with `textContent`. `messagesLeft` is how many
  more questions the player can ask **in this case, to all its suspects
  together**: 20 to start, counted across every run of the case, so a new run
  doesn't reset it. It is 0 after the last allowed question. A question to one
  suspect lowers the count for all of them.
- `chat.send.noSuspect`: 422, same as the links and accusation one.
- `chat.send.noPersona`: 422. A real suspect who can't be chatted with (the case
  gives them no persona). Every case can be solved without chat.
- `chat.send.noMessagesLeft`: 409. All 20 questions for this case are used up.
- `chat.send.rateLimited`: 429, with a `Retry-After` header in seconds.
- `chat.send.chatUnavailable`: 503. The AI provider failed or timed out, chat
  is switched off on this server, or the server's daily limit on AI calls is
  reached. Nothing is counted against the cap, so retrying is safe.

`GET /runs/:runId/chat/:suspectId` is the conversation so far, so the chat can
be redrawn on load (the server is the source of truth; nothing goes in
localStorage). It also tells the page up front whether a suspect can be
chatted with.

- `chat.history.ok`: 200, `{ messages: [ { role, text } ], messagesLeft }`.
  `role` is `player` or `suspect`, oldest first, this run only. `messages` is
  empty before the first question. `messagesLeft` is the same case-wide count
  as in `chat.send.ok`, so it's the same whichever suspect you ask about.
- `chat.history.noSuspect`: 404. The suspect id in the address isn't in this case.
- `chat.history.noPersona`: 422, same as `chat.send.noPersona`.

## Source tab by address (contract change, needs frontend review)

`GET /runs/:runId/source?path=<address>` is new, next to the existing
`GET /runs/:runId/source/:pageId` (unchanged). `path` is the address the case
site was asked for without the `/r/<siteKey>` part: a pathname starting with
`/`, optionally with `?query`, URL-encoded as one parameter, e.g.
`?path=%2Fline%3Ftime%3D10%253A42`. It is matched the way the case site
matches it: same query in any order, else the same pathname without a query.
Some Case 2 pages are not in the case file's `pages` (the player finds them
by address), so the source tab has to ask by address for those.

- 200: `{ pageId, path, html }` like `source.get.ok`. `path` is the matched
  page's own path, which may differ from the one asked for (a fallback, or
  params in another order).
- 404 `noPage` (`source.byPath.noPage`) when no page matches.
- 400 `badBody` when `path` is missing or doesn't start with `/`.

## Cookie jar (contract change, needs frontend review)

`GET /runs/:runId/cookies?path=<address>` is new, for the Toolkit's Cookie jar
(Case 3). `path` works exactly like the source tab's by-address call above.
The example is Case 3's 9:40 PM door session.

- 200: `{ pageId, path, cookies }`. Each cookie is `{ name, value, expires, path }`:
  - `expires` is when the cookie runs out in the story, like
    `"2026-11-27T22:40:00Z"`, or `null` if it has none. Show it as a clock time
    in story mode, or as it is in hard mode.
  - `path` is the cookie's path on the case site, `"/"` for the whole site.
  - A page that sets no cookies gives `cookies: []`.
- 404 `noPage` (`cookies.byPath.noPage`) when no page matches.
- 400 `badBody` when `path` is missing or doesn't start with `/`.

The case site also sets the same cookies for real when it serves the page, so
they show up in the browser's own dev tools and `document.cookie`. A browser
never tells a page when a cookie expires, which is why the jar asks the API.
In `api.js`: `getCookies(runId, address)`; `getSourceByPath(runId, address)`
is there too now.

## Badges on `me.get.ok` (contract change, needs frontend review)

`badges` is `[ { badgeId, earnedAt } ]`, newest first, and empty for a new
player. Only ids come from the API: badge names, art and rules live in code.

## Case file fields (contract change, needs frontend review)

`cases.get.ok` now shows every field a case file can carry:

- `suspects[].statement`: what each suspect says, shown before the player investigates.
- `witnesses`: `[ { name, role, statement } ]`, people who aren't suspects.
- `tools`: the Toolkit tabs this case unlocks, e.g. `["source", "inspector"]` for Case 1, `["source", "url"]` for Case 2,
  `["source", "inspector", "url", "cookies"]` for Case 3.
- `ama.tutorial`: Ama's lines introducing the case's new tool, in order.

All four are optional in a case package, so a real case may leave one out.
`cases.get.ok` is the real Case 1 case file. Case 1 has no witnesses, so it
shows `witnesses: []`; Case 2's case file has two, in the shape above.

## Scoring and the run clock (contract change, needs frontend review)

The score rule is settled and lives in `server/engine/scoring.js`. The server
decides every score; the client never sends one.

- `accusation.make.ok` adds `scoreBreakdown`:
  `{ base, hints, wrongAccusations, extraClues, timeBonus }`. `base` is 100,
  `hints` and `wrongAccusations` are 0 or less, `extraClues` and `timeBonus`
  are 0 or more. They add up to `score` before the floor at 0, so `score` can
  be above 100. `timeBonus` is 0 unless the run is timed.
- `runs.get.ok` adds:
  - `startedAt`: when the run started (ISO time, the server's clock).
  - `closedAt`: when the right accusation closed it, `null` while active.
  - `targetMinutes`: the timed-mode target (Easy 15, Medium 20, Hard 30),
    `null` for story and hard runs. Draw the clock from `startedAt` and
    `targetMinutes`; going over the target never ends the run.
  - `scoreBreakdown`: the same object as on the accusation, `null` while active.
- The fixture shows an active timed run, so `closedAt` and `scoreBreakdown`
  are `null` there.
