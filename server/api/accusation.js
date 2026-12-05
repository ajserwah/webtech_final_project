// Accusation: name the culprit. Right suspect with every required clue pinned
// on them closes the run with a score (rule in engine/scoring.js). Every
// attempt is recorded.
// The accusation panel on the play screen (web/js/pieces/accusation-panel.js)
// calls this. A noProof answer is a gentle nudge: the right person, but the
// board doesn't prove it yet. It costs no points (see engine/scoring.js).
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { validate } = require("./validate");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");
const { runClosed } = require("./hints");
const { scoreRun, countExtraClues, runTargetMinutes } = require("../engine/scoring");

const router = express.Router();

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

// POST /api/runs/:runId/accusation with { suspectId }. Answers { result, line }
// and, when the case closes, the score, its breakdown and the lesson card.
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
    // elapsed uses the database clock: now() is fixed for the whole
    // transaction, so it matches the closed_at written below.
    const locked = await client.query(
      // extract(epoch FROM interval) turns the time since the run began into
      // seconds. FOR UPDATE holds the row until COMMIT.
      "SELECT status, extract(epoch FROM now() - started_at)::float8 AS elapsed FROM runs WHERE id = $1 FOR UPDATE",
      [run.id],
    );
    if (locked.rows[0]?.status !== "active") throw runClosed();

    const linked = await client.query(
      // Which clues are pinned on the accused suspect. Links on other suspects
      // don't matter to the verdict.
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
      const found = await client.query("SELECT clue_id FROM found_clues WHERE run_id = $1", [run.id]);
      const { score, scoreBreakdown } = scoreRun({
        hintLevels: hints.rows.map((row) => row.level),
        wrongAccusations: wrong.rows[0].count,
        extraClues: countExtraClues(found.rows.map((row) => row.clue_id), secret.requiredClues),
        targetMinutes: runTargetMinutes(run.mode, loaded.public.label),
        elapsedSeconds: locked.rows[0].elapsed,
      });
      const closed = await client.query(
        // "AND status = 'active'" is a second guard on top of the row lock: if the
        // run somehow closed already, no row changes and we report runClosed.
        "UPDATE runs SET status = 'closed', closed_at = now(), score = $2, score_breakdown = $3 WHERE id = $1 AND status = 'active'",
        [run.id, score, JSON.stringify(scoreBreakdown)],
      );
      if (closed.rowCount !== 1) throw runClosed();
      body.score = score;
      body.scoreBreakdown = scoreBreakdown;
      body.lessonCard = { title: secret.lessonCard.title, parts: [...secret.lessonCard.parts] };
    }

    await client.query(
      // Recorded after scoring, so this accusation doesn't count as one of its own
      // earlier wrong ones.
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

module.exports = { router, judge, accusationLine };
