// Runs: start a play-through of a case and load it again.
// A run is one attempt at one case by one player: it has its own id, its own
// case-site address (siteKey), its own clue tokens, and ends "closed" when the
// right accusation is made (accusation.js). A player can have many runs of the
// same case. The start-case piece (web/js/pieces/start-case.js) creates runs;
// the play screen (web/js/play.js) loads one with GET /runs/:runId.
const crypto = require("crypto");
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { validate } = require("./validate");
const { requireUser } = require("./auth");
const { requireUnlocked } = require("./cases");
const { runTargetMinutes } = require("../engine/scoring");
const { publicOrigin } = require("../serve-config");

// story: no clock. timed: a target time with a bonus for finishing early
// (engine/scoring.js). hard: no Detective Toolkit; the player uses the real
// browser's developer tools and pastes codes into the Notebook.
const MODES = ["story", "timed", "hard"];

const router = express.Router();

function noRun() {
  return new ApiError(404, "noRun", "That case file could not be found.");
}

// Where case sites are served (the sites origin), so the play screen can load
// them in its browser frame. Falls back to the local sites port in development.
function sitesOrigin() {
  return publicOrigin(process.env.SITES_ORIGIN, `http://localhost:${process.env.PORT_SITES || 3001}`);
}

// "r_" plus 16 hex characters. Random, so run ids don't reveal how many runs exist.
function newRunId() {
  return "r_" + crypto.randomBytes(8).toString("hex");
}

// Part of the case site URL. Unguessable, so one player can't open another's run.
function newSiteKey() {
  return crypto.randomBytes(16).toString("base64url"); // 22 url-safe characters
}

// Only the owner's run. Unknown and someone else's runs are both noRun, so
// run ids can't be probed.
async function findOwnRun(runId, userId) {
  const { rows } = await db.query(
    "SELECT id, case_id, site_key, mode, status, score, score_breakdown, started_at, closed_at FROM runs WHERE id = $1 AND user_id = $2",
    [runId, userId],
  );
  if (rows.length === 0) throw noRun();
  return rows[0];
}

// A run's evidence board links, in a stable order. Shared with links.js so
// GET /runs/:runId and the link routes always agree.
async function listLinks(runId) {
  const { rows } = await db.query(
    "SELECT clue_id, suspect_id FROM links WHERE run_id = $1 ORDER BY clue_id, suspect_id",
    [runId],
  );
  return rows.map((row) => ({ clueId: row.clue_id, suspectId: row.suspect_id }));
}

// POST /api/cases/:caseId/runs: start a new run. Body { mode? }, story by default.
router.post("/cases/:caseId/runs", requireUser, async (req, res) => {
  const { mode = "story" } = validate(req.body, { mode: "string?" });
  // Second pass checks the value is one of the modes (the first only checked
  // it is a string, since it's optional).
  validate({ mode }, { mode: MODES });

  const caseId = req.params.caseId;
  await requireUnlocked(req.app.locals.cases, caseId, req.user.id);

  const runId = newRunId();
  const siteKey = newSiteKey();
  await db.query(
    "INSERT INTO runs (id, user_id, case_id, site_key, mode) VALUES ($1, $2, $3, $4, $5)",
    [runId, req.user.id, caseId, siteKey, mode],
  );

  res.status(201).json({ runId, siteBase: `${sitesOrigin()}/r/${siteKey}` });
});

// GET /api/runs/:runId: everything the play screen needs to rebuild a run after
// a reload: found clues (with their Notebook text), crime board links, hints
// used, the score, and the clock times.
router.get("/runs/:runId", requireUser, async (req, res) => {
  const run = await findOwnRun(req.params.runId, req.user.id);
  const loaded = req.app.locals.cases?.get(run.case_id);
  const secretClues = loaded?.secret.clues ?? [];
  const notebookText = new Map(secretClues.map((clue) => [clue.id, clue.notebookText]));

  // Three independent queries, run at the same time.
  const [clues, links, hints] = await Promise.all([
    db.query("SELECT clue_id, found_at FROM found_clues WHERE run_id = $1 ORDER BY found_at, clue_id", [run.id]),
    listLinks(run.id),
    db.query("SELECT count(*)::int AS count FROM hints_used WHERE run_id = $1", [run.id]),
  ]);

  res.json({
    runId: run.id,
    caseId: run.case_id,
    siteBase: `${sitesOrigin()}/r/${run.site_key}`,
    mode: run.mode,
    status: run.status,
    clues: clues.rows.map((row) => ({
      clueId: row.clue_id,
      notebookText: notebookText.get(row.clue_id) ?? null,
      foundAt: row.found_at.toISOString(),
    })),
    links,
    hintsUsed: hints.rows[0].count,
    score: run.score,
    // The play screen draws its clock from these. Times are the database's.
    startedAt: run.started_at.toISOString(),
    closedAt: run.closed_at ? run.closed_at.toISOString() : null,
    targetMinutes: runTargetMinutes(run.mode, loaded?.public.label),
    // Saved when the run closed; null while it is active.
    scoreBreakdown: run.score_breakdown ?? null,
  });
});

module.exports = { router, findOwnRun, listLinks };
