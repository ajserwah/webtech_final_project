// Cases: the case list and one case's public case file.
//
// Unlock rule: the lowest-numbered case is always open. Every other case opens
// once the player has a closed run of the case just before it in number order
// (case N needs case N-1). Nothing from secret.json is sent from here.
// Each case package is cases/<id>/ with case.json (public: title, story, suspects,
// pages) and secret.json (culprit, clues, Ama's lines; server only). They are
// loaded once at startup by server/engine/cases.js into app.locals.cases.
// Used by the case list page (web/js/cases.js) and the case page (web/js/case.js).
// requireUnlocked is reused by runs.js so a locked case can't be started.
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { requireUser } = require("./auth");

const router = express.Router();

function noCase() {
  return new ApiError(404, "noCase", "There is no case with that id.");
}

function lockedError(previous) {
  return new ApiError(403, "locked", `Close case ${previous.number} to unlock.`);
}

// Loaded cases' public data, lowest number first.
function sortedCases(cases) {
  return [...(cases?.values() ?? [])].map((c) => c.public).sort((a, b) => a.number - b.number);
}

// The case that has to be closed before caseId opens, or null when caseId is
// already open. closedIds is the set of case ids the player has closed.
function lockedBy(cases, caseId, closedIds) {
  const list = sortedCases(cases);
  const index = list.findIndex((c) => c.id === caseId);
  // Unknown case (-1) or the first case (0): nothing locks it.
  if (index <= 0) return null;
  const previous = list[index - 1];
  return closedIds.has(previous.id) ? null : previous;
}

// Ids of the cases this player has at least one closed run of.
async function closedCaseIds(userId) {
  const { rows } = await db.query(
    "SELECT DISTINCT case_id FROM runs WHERE user_id = $1 AND status = 'closed'",
    [userId],
  );
  return new Set(rows.map((row) => row.case_id));
}

// Throws 404 noCase for an unknown case and 403 locked for a locked one.
async function requireUnlocked(cases, caseId, userId) {
  if (!cases?.has(caseId)) throw noCase();
  const previous = lockedBy(cases, caseId, await closedCaseIds(userId));
  if (previous) throw lockedError(previous);
}

// GET /api/cases: every case with its locked/closed state for this player.
router.get("/cases", requireUser, async (req, res) => {
  const cases = req.app.locals.cases;
  const closedIds = await closedCaseIds(req.user.id);
  res.json({
    cases: sortedCases(cases).map((c) => {
      const locked = lockedBy(cases, c.id, closedIds) !== null;
      return {
        id: c.id,
        number: c.number,
        concept: c.concept,
        theme: c.theme,
        locked,
        closed: closedIds.has(c.id),
        // A locked case shows its number, concept and theme but not its title, so the
        // list can tease what's next without spoiling it.
        title: locked ? null : c.title,
      };
    }),
  });
});

// GET /api/cases/:caseId: the public case file (story, suspects, pages).
router.get("/cases/:caseId", requireUser, async (req, res) => {
  const cases = req.app.locals.cases;
  await requireUnlocked(cases, req.params.caseId, req.user.id);
  // case.json is public by contract; the loader refuses secret-only keys in it.
  res.json(cases.get(req.params.caseId).public);
});

module.exports = { router, lockedBy, requireUnlocked, noCase };
