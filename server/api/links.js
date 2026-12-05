// Links: pin and unpin found clues on suspects on the evidence board.
// The board is the player's own notes: nothing here says whether a link is right.
// The board is the crime board on the play screen (web/js/pieces/crime-board.js).
// A link is one found clue pinned on one suspect. Links matter at the end: an
// accusation only closes the case when every required clue is linked to the
// culprit (accusation.js). Both routes answer with the run's full link list so
// the board can redraw from it.
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { validate } = require("./validate");
const { requireUser } = require("./auth");
const { findOwnRun, listLinks } = require("./runs");

const router = express.Router();

// Both routes take the same body: which clue, on which suspect.
const BODY = { clueId: "string", suspectId: "string" };

// The player's run, refused once it is closed: a solved board is frozen.
async function openRun(req) {
  const run = await findOwnRun(req.params.runId, req.user.id);
  if (run.status === "closed") {
    throw new ApiError(409, "runClosed", "This case is closed. Start a new run to keep playing.");
  }
  return run;
}

// PUT /api/runs/:runId/links: pin a clue on a suspect. PUT because pinning the
// same pair twice changes nothing.
router.put("/runs/:runId/links", requireUser, async (req, res) => {
  const run = await openRun(req);
  const { clueId, suspectId } = validate(req.body, BODY);

  const suspects = req.app.locals.cases?.get(run.case_id)?.public.suspects ?? [];
  if (!suspects.some((suspect) => suspect.id === suspectId)) {
    throw new ApiError(422, "noSuspect", "There's no suspect by that name in this case.");
  }

  const found = await db.query(
    // Only clues this run has actually found can be pinned, so a player can't pin
    // clue ids guessed from elsewhere.
    "SELECT 1 FROM found_clues WHERE run_id = $1 AND clue_id = $2",
    [run.id, clueId],
  );
  if (found.rows.length === 0) {
    throw new ApiError(422, "clueNotFound", "You haven't found that clue yet.");
  }

  await db.query(
    "INSERT INTO links (run_id, clue_id, suspect_id) VALUES ($1, $2, $3) ON CONFLICT (run_id, clue_id, suspect_id) DO NOTHING",
    [run.id, clueId, suspectId],
  );

  res.json({ links: await listLinks(run.id) });
});

// Idempotent: removing a link that isn't there is still 200.
// DELETE /api/runs/:runId/links: unpin. The pair goes in the JSON body.
router.delete("/runs/:runId/links", requireUser, async (req, res) => {
  const run = await openRun(req);
  const { clueId, suspectId } = validate(req.body, BODY);

  await db.query(
    "DELETE FROM links WHERE run_id = $1 AND clue_id = $2 AND suspect_id = $3",
    [run.id, clueId, suspectId],
  );

  res.json({ links: await listLinks(run.id) });
});

module.exports = router;
