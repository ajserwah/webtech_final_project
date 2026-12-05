// Clues: save a clue token found on the case site.
// A clue token (or clue code) is the 8-character code hidden in a case page for
// each clue (engine/tokens.js). The player finds it with the Toolkit or the
// browser's dev tools and submits it here from the Notebook. A right token
// saves the clue to the run and returns Ama's reaction; a decoy or a typo
// gets 422 notEvidence.
const express = require("express");
const db = require("../db/pool");
const tokens = require("../engine/tokens");
const { ApiError } = require("./errors");
const { validate } = require("./validate");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");
const { createRateLimiter } = require("./rate-limit");

// Every attempt counts, right or wrong.
// Ten tries a minute per run is plenty for a human and stops a script from
// guessing codes.
const ATTEMPTS_PER_MINUTE = 10;
const limiter = createRateLimiter({ limit: ATTEMPTS_PER_MINUTE, windowMs: 60_000 });

const router = express.Router();

// POST /api/runs/:runId/clues with { token }.
router.post("/runs/:runId/clues", requireUser, async (req, res) => {
  const run = await findOwnRun(req.params.runId, req.user.id);
  if (run.status === "closed") {
    throw new ApiError(409, "runClosed", "This case is closed. Start a new run to keep playing.");
  }

  // Rate limit before validating the body, so even malformed tries count.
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
    // Submitting the same clue twice is fine: it stays found, with its first time.
    "INSERT INTO found_clues (run_id, clue_id) VALUES ($1, $2) ON CONFLICT (run_id, clue_id) DO NOTHING",
    [run.id, clueId],
  );

  const clue = secretClues.find((c) => c.id === clueId);
  res.json({ clueId: clue.id, notebookText: clue.notebookText, amaReaction: clue.amaReaction });
});

module.exports = router;
