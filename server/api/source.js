// Source tab: the HTML of one case page exactly as this run's case site sends it.
//
//   GET /runs/:runId/source/:pageId      a listed page by id (unlisted ids are
//                                        not found here: the id would give them away)
//   GET /runs/:runId/source?path=<path>  any page by the address the player is on,
//                                        query string included, matched like the
//                                        case site does (findPage). Knowing the
//                                        address is the same as having found the page.
const express = require("express");
const { ApiError } = require("./errors");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");
const { findPage } = require("../engine/cases");
const { renderPage } = require("../sites/render");

const router = express.Router();

function noPage() {
  return new ApiError(404, "noPage", "That page isn't part of this case.");
}

async function ownCase(req) {
  const run = await findOwnRun(req.params.runId, req.user.id);
  const caseEntry = req.app.locals.cases?.get(run.case_id);
  if (!caseEntry) throw new ApiError(404, "noRun", "That case file could not be found.");
  return { run, caseEntry };
}

function sendPage(res, caseEntry, page, run) {
  const html = renderPage(caseEntry, page.id, { runId: run.id, siteKey: run.site_key });
  res.json({ pageId: page.id, path: page.path, html });
}

// Closed runs can still be read. The reporter tag stays in: the tab shows
// what the player's browser received, like View Source.
router.get("/runs/:runId/source/:pageId", requireUser, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { run, caseEntry } = await ownCase(req);

  const page = caseEntry.public.pages.find((p) => p.id === req.params.pageId);
  if (!page) throw noPage();
  sendPage(res, caseEntry, page, run);
});

// path is what the case site was asked for, minus "/r/<siteKey>": a pathname
// starting with "/", optionally "?query". A "#fragment" is ignored, as a
// browser never sends one. The response's path is the matched page's own path,
// so a fallback ("/line?time=09:00" -> "/line") shows which page it was.
router.get("/runs/:runId/source", requireUser, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { run, caseEntry } = await ownCase(req);

  const asked = req.query.path;
  if (typeof asked !== "string" || !asked.startsWith("/")) {
    throw new ApiError(400, "badBody", 'path must be a page address starting with "/".');
  }
  const address = asked.split("#")[0];
  const at = address.indexOf("?");
  let pathname = at === -1 ? address : address.slice(0, at);
  const search = at === -1 ? "" : address.slice(at + 1);
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    throw noPage();
  }

  const page = findPage(caseEntry, pathname, search);
  if (!page) throw noPage();
  sendPage(res, caseEntry, page, run);
});

module.exports = router;
