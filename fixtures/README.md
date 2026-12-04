# Fixtures

Example API responses. The frontend uses them as fake data until each real
endpoint exists (open any page with `?fake`); the backend's tests check that
real responses have exactly the same keys.

- One file per outcome: `area.action.outcome.json`. The success case is `.ok`.
- Every success and every error an endpoint can return gets its own file.
  Errors are `{ "error": { "code", "message" } }`.
- Values are realistic Case 1 data. Scores are placeholders until scoring is set.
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
  more questions the player can ask **this suspect in this case**: 20 to start
  (placeholder), counted across every run of the case, so a new run doesn't
  reset it. It is 0 after the last allowed question.
- `chat.send.noSuspect`: 422, same as the links and accusation one.
- `chat.send.noPersona`: 422. A real suspect who can't be chatted with (the case
  gives them no persona). Every case can be solved without chat.
- `chat.send.noMessagesLeft`: 409. The cap for this suspect is used up.
- `chat.send.rateLimited`: 429, with a `Retry-After` header in seconds.
- `chat.send.chatUnavailable`: 503. The AI provider failed or timed out.
  Nothing is counted against the cap, so retrying is safe.

`GET /runs/:runId/chat/:suspectId` is the conversation so far, so the chat can
be redrawn on load (the server is the source of truth; nothing goes in
localStorage). It also tells the page up front whether a suspect can be
chatted with.

- `chat.history.ok`: 200, `{ messages: [ { role, text } ], messagesLeft }`.
  `role` is `player` or `suspect`, oldest first, this run only. `messages` is
  empty before the first question. `messagesLeft` is the same count as in
  `chat.send.ok`.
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

## Badges on `me.get.ok` (contract change, needs frontend review)

`badges` is `[ { badgeId, earnedAt } ]`, newest first, and empty for a new
player. Only ids come from the API: badge names, art and rules live in code.

## Case file fields (contract change, needs frontend review)

`cases.get.ok` now shows every field a case file can carry:

- `suspects[].statement`: what each suspect says, shown before the player investigates.
- `witnesses`: `[ { name, role, statement } ]`, people who aren't suspects.
- `tools`: the Toolkit tabs this case unlocks, e.g. `["source", "inspector"]` for Case 1, `["source", "url"]` for Case 2.
- `ama.tutorial`: Ama's lines introducing the case's new tool, in order.

All four are optional in a case package, so a real case may leave one out.
`cases.get.ok` is the real Case 1 case file. Case 1 has no witnesses, so it
shows `witnesses: []`; Case 2's case file has two, in the shape above.
