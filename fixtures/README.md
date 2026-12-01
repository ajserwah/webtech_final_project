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
| `runClosed` | 409    | The run is closed (solved). Any call that changes a run: clues, links, hints, accusation. |
| `notFound`  | 404    | Anything else that doesn't exist (case, page).    |
| `server`    | 500    | Something broke on our side.                      |

## Endpoint-specific statuses

- `links.put.clueNotFound`, `links.put.noSuspect`: 422.
- `clues.save.rateLimited`: 429.
- `hints.next.noMoreHints`: 409.
- `source.get.noPage`: 404.
- `accusation.make.noSuspect`: 422.
- `accusation.make.ok`, `.noProof`, `.wrong`: all 200. Only `ok` (`result: "correct"`)
  has `score` and `lessonCard`, and it closes the run.
- `cases.get.locked`: 403 `locked`. Also returned by `POST /cases/:caseId/runs`
  for a locked case.
- `noCase`: 404 from `GET /cases/:caseId` and `POST /cases/:caseId/runs` for an
  unknown case id (see `runs.create.noCase`).
