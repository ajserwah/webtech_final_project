// Source tab and Cookie jar: what this run's case site sends for a page.
//
//   GET /runs/:runId/source/:pageId      a listed page's HTML by id (unlisted ids are
//                                        not found here: the id would give them away)
//   GET /runs/:runId/source?path=<path>  any page's HTML by the address the player is
//                                        on, query string included, matched like the
//                                        case site does (findPage). Knowing the
//                                        address is the same as having found the page.
//   GET /runs/:runId/cookies?path=<path> the cookies that page sets, matched the same
//                                        way, with the story's expiry (a browser never
//                                        tells a page a cookie's expiry).
// These feed the Detective Toolkit's Source and Cookies tabs
// (web/js/pieces/toolkit.js). The case site itself runs on the sites origin,
// which the game page can't read (different origin), so the Toolkit asks the
// game API for the same HTML instead. Both render through server/sites/render.js,
// so the Toolkit shows exactly the tokens and decoys the frame shows.
const express = require("express");
const { ApiError } = require("./errors");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");
const { findPage } = require("../engine/cases");
const { renderPage, renderCookies } = require("../sites/render");

const router = express.Router();

function noPage() {
  return new ApiError(404, "noPage", "That page isn't part of this case.");
}

// The player's own run and its loaded case package.
async function ownCase(req) {
  const run = await findOwnRun(req.params.runId, req.user.id);
  const caseEntry = req.app.locals.cases?.get(run.case_id);
  if (!caseEntry) throw new ApiError(404, "noRun", "That case file could not be found.");
  return { run, caseEntry };
}

// Render the page for this run (its clue tokens and decoys filled in) and send
// it as JSON.
function sendPage(res, caseEntry, page, run) {
  const html = renderPage(caseEntry, page.id, { runId: run.id, siteKey: run.site_key });
  res.json({ pageId: page.id, path: page.path, html });
}

// Every route here sends Cache-Control: no-store: the HTML holds this run's
// clue tokens, so no browser or proxy cache should keep a copy.
//
// GET by page id. Closed runs can still be read. The reporter tag stays in:
// the tab shows what the player's browser received, like View Source.
router.get("/runs/:runId/source/:pageId", requireUser, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { run, caseEntry } = await ownCase(req);

  const page = caseEntry.public.pages.find((p) => p.id === req.params.pageId);
  if (!page) throw noPage();
  sendPage(res, caseEntry, page, run);
});

// path is what the case site was asked for, minus "/r/<siteKey>": a pathname
// starting with "/", optionally "?query". A "#fragment" is ignored, as a
// browser never sends one. Responses give the matched page's own path, so a
// fallback ("/line?time=09:00" -> "/line") shows which page it was.
function pageAtAddress(caseEntry, asked) {
  if (typeof asked !== "string" || !asked.startsWith("/")) {
    throw new ApiError(400, "badBody", 'path must be a page address starting with "/".');
  }
  // Split "/path?query" by hand: URL() would need a base and would normalise
  // the query, while findPage expects the raw search string.
  const address = asked.split("#")[0];
  const at = address.indexOf("?");
  let pathname = at === -1 ? address : address.slice(0, at);
  const search = at === -1 ? "" : address.slice(at + 1);
  try {
    // A broken escape such as "%E0" throws; treat it as a page that doesn't exist.
    pathname = decodeURIComponent(pathname);
  } catch {
    throw noPage();
  }

  const page = findPage(caseEntry, pathname, search);
  if (!page) throw noPage();
  return page;
}

router.get("/runs/:runId/source", requireUser, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { run, caseEntry } = await ownCase(req);
  sendPage(res, caseEntry, pageAtAddress(caseEntry, req.query.path), run);
});

// A page that sets no cookies gives an empty list.
router.get("/runs/:runId/cookies", requireUser, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { run, caseEntry } = await ownCase(req);
  const page = pageAtAddress(caseEntry, req.query.path);
  const cookies = renderCookies(caseEntry, page.id, { runId: run.id, siteKey: run.site_key });
  res.json({ pageId: page.id, path: page.path, cookies });
});

module.exports = router;
