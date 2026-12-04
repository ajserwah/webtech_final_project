// Accusation: name the culprit. Right suspect with every required clue pinned
// on them closes the run with a score. Every attempt is recorded.
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { validate } = require("./validate");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");
const { hintCost, runClosed } = require("./hints");

const router = express.Router();

const START_SCORE = 100;
const WRONG_ACCUSATION_PENALTY = 10;

// PLACEHOLDER until the group decides on scoring: start at 100, take off what
// each hint already used cost (hintCost from hints.js), take off 10 for each
// earlier wrong accusation, never below 0. noProof attempts cost nothing.
function scoreRun({ hintLevels, wrongAccusations }) {
  const hintTotal = hintLevels.reduce((sum, level) => sum + hintCost(level), 0);
  return Math.max(0, START_SCORE - hintTotal - WRONG_ACCUSATION_PENALTY * wrongAccusations);
}

// correct: the culprit, with every required clue linked to them on the board.
// noProof: the culprit, but some required clue isn't linked to them yet.
// wrong:   anyone else.
function judge(secret, suspectId, linkedClueIds) {
  if (suspectId !== secret.culprit) return "wrong";
  return secret.requiredClues.every((id) => linkedClueIds.has(id)) ? "correct" : "noProof";
}

// What Ama says. accusation.wrong is one line for everyone, or an object with
// a line per wrong suspect (the loader checks every non-culprit has one).
function accusationLine(secret, result, suspectId) {
  const line = secret.accusation[result];
  if (result === "wrong" && typeof line === "object") return line[suspectId];
  return line;
}

router.post("/runs/:runId/accusation", requireUser, async (req, res) => {
  const run = await findOwnRun(req.params.runId, req.user.id);
  if (run.status === "closed") throw runClosed();
  const { suspectId } = validate(req.body, { suspectId: "string" });

  const loaded = req.app.locals.cases?.get(run.case_id);
  const suspects = loaded?.public.suspects ?? [];
  if (!suspects.some((suspect) => suspect.id === suspectId)) {
    throw new ApiError(422, "noSuspect", "There's no suspect by that name in this case.");
  }
  const secret = loaded.secret;

  // One transaction with the runs row locked, so two accusations at once
  // can't both close and score the run. The loser sees runClosed.
  const client = await db.getPool().connect();
  let body;
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT status FROM runs WHERE id = $1 FOR UPDATE", [run.id]);
    if (locked.rows[0]?.status !== "active") throw runClosed();

    const linked = await client.query(
      "SELECT clue_id FROM links WHERE run_id = $1 AND suspect_id = $2",
      [run.id, suspectId],
    );
    const result = judge(secret, suspectId, new Set(linked.rows.map((row) => row.clue_id)));

    body = { result, line: accusationLine(secret, result, suspectId) };

    if (result === "correct") {
      // One client runs one query at a time, so these go in turn.
      const hints = await client.query("SELECT level FROM hints_used WHERE run_id = $1", [run.id]);
      const wrong = await client.query(
        "SELECT count(*)::int AS count FROM accusations WHERE run_id = $1 AND result = 'wrong'",
        [run.id],
      );
      const score = scoreRun({
        hintLevels: hints.rows.map((row) => row.level),
        wrongAccusations: wrong.rows[0].count,
      });
      const closed = await client.query(
        "UPDATE runs SET status = 'closed', closed_at = now(), score = $2 WHERE id = $1 AND status = 'active'",
        [run.id, score],
      );
      if (closed.rowCount !== 1) throw runClosed();
      body.score = score;
      body.lessonCard = { title: secret.lessonCard.title, parts: [...secret.lessonCard.parts] };
    }

    await client.query(
      "INSERT INTO accusations (run_id, suspect_id, result) VALUES ($1, $2, $3)",
      [run.id, suspectId, result],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  res.json(body);
});

module.exports = { router, scoreRun, judge, accusationLine };
