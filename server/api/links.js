// Links: pin and unpin found clues on suspects on the evidence board.
// The board is the player's own notes: nothing here says whether a link is right.
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { validate } = require("./validate");
const { requireUser } = require("./auth");
const { findOwnRun, listLinks } = require("./runs");

const router = express.Router();

const BODY = { clueId: "string", suspectId: "string" };

async function openRun(req) {
  const run = await findOwnRun(req.params.runId, req.user.id);
  if (run.status === "closed") {
    throw new ApiError(409, "runClosed", "This case is closed. Start a new run to keep playing.");
  }
  return run;
}

router.put("/runs/:runId/links", requireUser, async (req, res) => {
  const run = await openRun(req);
  const { clueId, suspectId } = validate(req.body, BODY);

  const suspects = req.app.locals.cases?.get(run.case_id)?.public.suspects ?? [];
  if (!suspects.some((suspect) => suspect.id === suspectId)) {
    throw new ApiError(422, "noSuspect", "There's no suspect by that name in this case.");
  }

  const found = await db.query(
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
