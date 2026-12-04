// Hints: give the next hint for a run, one at a time.
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");

const router = express.Router();

function runClosed() {
  return new ApiError(409, "runClosed", "This case is closed. Start a new run to keep playing.");
}

function noMoreHints() {
  return new ApiError(409, "noMoreHints", "That's every hint for this case. You already have what you need.");
}

// PLACEHOLDER until scoring is decided: level 1 is free, level 2 costs 5,
// level 3 and up cost 10.
function hintCost(level) {
  if (level <= 1) return 0;
  if (level === 2) return 5;
  return 10;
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
    const level = used.rows[0].count + 1;
    const text = clue.hints?.[level - 1];
    if (typeof text !== "string") throw noMoreHints();

    await client.query(
      "INSERT INTO hints_used (run_id, clue_id, level) VALUES ($1, $2, $3)",
      [run.id, clue.id, level],
    );
    await client.query("COMMIT");
    hint = { level, text, cost: hintCost(level) };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  res.json(hint);
});

module.exports = { router, hintCost, nextHintClue, runClosed };
