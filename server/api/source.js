// Source tab: the HTML of one case page exactly as this run's case site sends it.
const express = require("express");
const { ApiError } = require("./errors");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");
const { renderPage } = require("../sites/render");

const router = express.Router();

// Closed runs can still be read. The reporter tag stays in: the tab shows
// what the player's browser received, like View Source.
router.get("/runs/:runId/source/:pageId", requireUser, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const run = await findOwnRun(req.params.runId, req.user.id);
  const caseEntry = req.app.locals.cases?.get(run.case_id);
  if (!caseEntry) throw new ApiError(404, "noRun", "That case file could not be found.");

  const page = caseEntry.public.pages.find((p) => p.id === req.params.pageId);
  if (!page) throw new ApiError(404, "noPage", "That page isn't part of this case.");

  const html = renderPage(caseEntry, page.id, { runId: run.id, siteKey: run.site_key });
  res.json({ pageId: page.id, path: page.path, html });
});

module.exports = router;
