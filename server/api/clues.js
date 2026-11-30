// Clues: save a clue token found on the case site.
const express = require("express");
const db = require("../db/pool");
const tokens = require("../engine/tokens");
const { ApiError } = require("./errors");
const { validate } = require("./validate");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");
const { createRateLimiter } = require("./rate-limit");

// Every attempt counts, right or wrong.
const ATTEMPTS_PER_MINUTE = 10;
const limiter = createRateLimiter({ limit: ATTEMPTS_PER_MINUTE, windowMs: 60_000 });

const router = express.Router();

router.post("/runs/:runId/clues", requireUser, async (req, res) => {
  const run = await findOwnRun(req.params.runId, req.user.id);
  if (run.status === "closed") {
    throw new ApiError(409, "runClosed", "This case is closed. Start a new run to keep playing.");
  }

  const { allowed, retryAfter } = limiter.hit(run.id);
  if (!allowed) {
    res.set("Retry-After", String(retryAfter));
    throw new ApiError(429, "rateLimited", "Too many tries in a row. Wait a minute, then try again.");
  }

  const { token } = validate(req.body, { token: "string" });

  const secretClues = req.app.locals.cases?.get(run.case_id)?.secret.clues ?? [];
  const clueId = tokens.check(run.id, token, secretClues.map((clue) => clue.id));
  if (!clueId) throw new ApiError(422, "notEvidence", "That is not evidence.");

  await db.query(
    "INSERT INTO found_clues (run_id, clue_id) VALUES ($1, $2) ON CONFLICT (run_id, clue_id) DO NOTHING",
    [run.id, clueId],
  );

  const clue = secretClues.find((c) => c.id === clueId);
  res.json({ clueId: clue.id, notebookText: clue.notebookText, amaReaction: clue.amaReaction });
});

module.exports = router;
