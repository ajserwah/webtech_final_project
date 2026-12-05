// Hints: give the next hint for a run, one at a time.
// Used by the hint button on the play screen (web/js/pieces/hint-button.js).
// Each clue in secret.json may have a list of hints, vaguest first. Asking
// again for the same clue gives the next level; levels cost more as they go
// (hintCost below). runClosed is shared with accusation.js.
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");
// What each hint costs is part of the score rule, so it lives in scoring.js.
const { hintCost } = require("../engine/scoring");

const router = express.Router();

function runClosed() {
  return new ApiError(409, "runClosed", "This case is closed. Start a new run to keep playing.");
}

function noMoreHints() {
  return new ApiError(409, "noMoreHints", "That's every hint for this case. You already have what you need.");
}

// The clue a hint should point at: the first required clue not found yet,
// then the first other clue not found yet. null when everything is found.
function nextHintClue(secret, foundIds) {
  const clues = secret?.clues ?? [];
  const byId = new Map(clues.map((clue) => [clue.id, clue]));
  const required = (secret?.requiredClues ?? []).map((id) => byId.get(id)).filter(Boolean);
  const requiredIds = new Set(required.map((clue) => clue.id));
  const ordered = [...required, ...clues.filter((clue) => !requiredIds.has(clue.id))];
  return ordered.find((clue) => !foundIds.has(clue.id)) ?? null;
}

router.post("/runs/:runId/hints", requireUser, async (req, res) => {
  const run = await findOwnRun(req.params.runId, req.user.id);
  if (run.status === "closed") throw runClosed();

  const secret = req.app.locals.cases?.get(run.case_id)?.secret;

  // One transaction, with the runs row locked, so two quick requests can't
  // both get the same level. The hint is recorded before it is sent.
  const client = await db.getPool().connect();
  let hint;
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT status FROM runs WHERE id = $1 FOR UPDATE", [run.id]);
    if (locked.rows[0]?.status !== "active") throw runClosed();

    const found = await client.query("SELECT clue_id FROM found_clues WHERE run_id = $1", [run.id]);
    const clue = nextHintClue(secret, new Set(found.rows.map((row) => row.clue_id)));
    if (!clue) throw noMoreHints();

    const used = await client.query(
      "SELECT count(*)::int AS count FROM hints_used WHERE run_id = $1 AND clue_id = $2",
      [run.id, clue.id],
    );
    // Levels count per clue: the first hint on a new clue is level 1 again.
    const level = used.rows[0].count + 1;
    const text = clue.hints?.[level - 1];
    // The clue has run out of hints. Nothing is recorded, so this costs nothing.
    if (typeof text !== "string") throw noMoreHints();

    await client.query(
      "INSERT INTO hints_used (run_id, clue_id, level) VALUES ($1, $2, $3)",
      [run.id, clue.id, level],
    );
    await client.query("COMMIT");
    hint = { level, text, cost: hintCost(level) };
  } catch (err) {
    // Undo anything half-written. Ignore a failed rollback so the real error is
    // the one reported.
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  res.json(hint);
});

module.exports = { router, hintCost, nextHintClue, runClosed };
