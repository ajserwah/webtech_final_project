// Case sites on the SITES origin: GET /r/:siteKey/<page path>[?query] serves
// one case page (listed or unlisted) for the run with that site_key, plus
// /reporter.js.
//
// No session middleware here on purpose: case pages must never see the
// game's login cookie.
// Mounted by server/index.js on the sites origin. The game's play screen loads
// these pages in its browser frame (an iframe, web/js/pieces/browser-frame.js)
// using the siteBase address from GET /api/runs/:runId. Anyone with the address
// can open it, which is why the site key is long and random.
const fs = require("fs");
const path = require("path");
const express = require("express");
const db = require("../db/pool");
const { findPage } = require("../engine/cases");
const { renderPage, renderCookies } = require("./render");
const { publicOrigin } = require("../serve-config");

const REPORTER_FILE = path.join(__dirname, "..", "..", "reporter", "reporter.js");

// Site keys are base64url (see newSiteKey in server/api/runs.js).
// Letters, digits, "_" and "-" only, so a bad key is refused before any query.
const SITE_KEY = /^[A-Za-z0-9_-]{1,64}$/;

const router = express.Router();

// The game's address, the only page allowed to frame case pages (see the
// Content-Security-Policy below).
function gameOrigin() {
  return publicOrigin(process.env.GAME_ORIGIN, `http://localhost:${process.env.PORT_GAME || 3000}`);
}

function notFound(res) {
  res.status(404).type("text/plain").send("Page not found.");
}

router.use((req, res, next) => {
  // nosniff: browsers must trust our Content-Type and never guess, so a text
  // response can't be run as a script.
  res.set("X-Content-Type-Options", "nosniff");
  next();
});

// Health check for the hosting platform. No database: just "the process is up".
router.get("/health", (req, res) => {
  res.json({ ok: true });
});

// Read on every request so edits show up without a restart. (Not sendFile:
// it refuses any path with a hidden "." folder in it, e.g. a checkout inside one.)
router.get("/reporter.js", async (req, res) => {
  const script = await fs.promises.readFile(REPORTER_FILE, "utf8");
  res.set("Cache-Control", "no-cache");
  res.type("text/javascript; charset=utf-8").send(script);
});

// /r/<key> without the trailing slash: send the browser to the home page.
// Without the slash, relative links on the home page would resolve against
// /r/ and miss the run's folder. The query string is kept.
router.get(/^\/r\/([^/]+)$/, (req, res) => {
  if (!SITE_KEY.test(req.params[0])) return notFound(res);
  // Everything from the "?" on, or "" when there's no query.
  const query = req.originalUrl.slice(req.originalUrl.split("?")[0].length);
  res.redirect(301, `/r/${req.params[0]}/${query}`);
});

// The cookies a page sets (secret.json "cookies"), scoped to this run's site:
// the case's path "/" is /r/<siteKey>/ here. Readable by the page's scripts
// (not HttpOnly), as a player is meant to read and change them. An expiry
// still in the future is sent as is; one already past in the real world would
// make the browser drop the cookie, so it is sent as a session cookie instead.
// The Cookie jar shows the story's expiry from the API either way.
function setCaseCookies(res, cookies, siteKey) {
  for (const cookie of cookies) {
    const expires = cookie.expires ? new Date(cookie.expires) : null;
    res.cookie(cookie.name, cookie.value, {
      path: `/r/${siteKey}${cookie.path}`,
      sameSite: "lax",
      // Send the value as written (no URL-encoding), so the Cookie jar and the
      // browser's own dev tools show the same text. Values are limited to safe
      // characters by the loader.
      encode: String,
      ...(expires && expires > new Date() ? { expires } : {}),
    });
  }
}

// /r/<siteKey>/<page path>: req.params[0] is the key, req.params[1] the path
// (starting with "/"). The query string is read from originalUrl.
router.get(/^\/r\/([^/]+)(\/.*)$/, async (req, res) => {
  const siteKey = req.params[0];
  const pagePath = req.params[1];
  if (!SITE_KEY.test(siteKey)) return notFound(res);

  const { rows } = await db.query("SELECT id, case_id FROM runs WHERE site_key = $1", [siteKey]);
  if (rows.length === 0) return notFound(res);
  const run = rows[0];

  const caseEntry = req.app.locals.cases?.get(run.case_id);
  if (!caseEntry) return notFound(res);

  // Listed and unlisted pages, matched on path and query string (exact, then
  // the same path with no query). See findPage in server/engine/cases.js.
  const at = req.originalUrl.indexOf("?");
  const search = at === -1 ? "" : req.originalUrl.slice(at + 1);
  const page = findPage(caseEntry, pagePath, search);
  if (!page) return notFound(res);

  res.set({
    // no-store: the page holds this run's tokens. no-referrer: links out of a
    // case page don't tell other sites the run's secret address.
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    // Shown in an iframe on the game origin, so no X-Frame-Options here.
    "Content-Security-Policy": `frame-ancestors ${gameOrigin()}`,
  });
  const runInfo = { runId: run.id, siteKey };
  setCaseCookies(res, renderCookies(caseEntry, page.id, runInfo), siteKey);
  res.type("html").send(renderPage(caseEntry, page.id, runInfo));
});

module.exports = router;
