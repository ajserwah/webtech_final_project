// Route tests for the case sites. Database-backed tests run only when
// TEST_DATABASE_URL is set (a scratch database that has had db:setup run).
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const { loadCases } = require("../engine/cases");

const TEST_DB = process.env.TEST_DATABASE_URL;
if (TEST_DB) process.env.DATABASE_URL = TEST_DB;
const SKIP_DB = TEST_DB ? false : "set TEST_DATABASE_URL to run database tests";
if (!process.env.TOKEN_SECRET) process.env.TOKEN_SECRET = "sites-test-secret";

const sites = require("./index");
const { renderPage, renderCookies } = require("./render");

const cases = loadCases(path.join(__dirname, "..", "..", "cases"), { includeUnderscore: true });

async function startSites(t) {
  const app = express();
  app.locals.cases = cases;
  app.use(sites);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

// --- No database needed ---

test("/reporter.js is served", async (t) => {
  const base = await startSites(t);
  const res = await fetch(base + "/reporter.js");
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get("content-type"), /javascript/);
  assert.strictEqual(res.headers.get("x-content-type-options"), "nosniff");
  const file = fs.readFileSync(path.join(__dirname, "..", "..", "reporter", "reporter.js"), "utf8");
  assert.strictEqual(await res.text(), file);
});

test("GET /health is 200 { ok: true } without a database", async (t) => {
  const base = await startSites(t);
  const res = await fetch(base + "/health");
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { ok: true });
});

test("malformed site key is 404 without a database lookup", async (t) => {
  const base = await startSites(t);
  const res = await fetch(base + "/r/bad%20key/");
  assert.strictEqual(res.status, 404);
});

// --- Database-backed ---

test("case pages by site key", { skip: SKIP_DB }, async (t) => {
  const db = require("../db/pool");
  const email = `sites-${Date.now()}-${crypto.randomBytes(3).toString("hex")}@test.invalid`;
  const runId = "r_" + crypto.randomBytes(8).toString("hex");
  const siteKey = crypto.randomBytes(16).toString("base64url");

  const { rows } = await db.query(
    "INSERT INTO users (display_name, email, password_hash) VALUES ('sites', $1, 'x') RETURNING id",
    [email],
  );
  await db.query(
    "INSERT INTO runs (id, user_id, case_id, site_key, mode) VALUES ($1, $2, '_test', $3, 'story')",
    [runId, rows[0].id, siteKey],
  );
  t.after(async () => {
    await db.query("DELETE FROM users WHERE email = $1", [email]);
    await db.getPool().end();
  });

  const savedOrigin = process.env.GAME_ORIGIN;
  process.env.GAME_ORIGIN = "http://game.example";
  t.after(() => {
    if (savedOrigin === undefined) delete process.env.GAME_ORIGIN;
    else process.env.GAME_ORIGIN = savedOrigin;
  });

  const base = await startSites(t);
  const stub = cases.get("_test");

  await t.test("unknown key is 404", async () => {
    const res = await fetch(base + "/r/NoSuchKeyAtAll123/");
    assert.strictEqual(res.status, 404);
  });

  await t.test("home page renders with headers", async () => {
    const res = await fetch(base + `/r/${siteKey}/`);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get("content-type"), /^text\/html/);
    assert.strictEqual(res.headers.get("cache-control"), "no-store");
    assert.strictEqual(res.headers.get("x-content-type-options"), "nosniff");
    assert.strictEqual(res.headers.get("referrer-policy"), "no-referrer");
    assert.strictEqual(res.headers.get("content-security-policy"), "frame-ancestors http://game.example");
    assert.strictEqual(res.headers.get("x-frame-options"), null);
    assert.strictEqual(res.headers.get("set-cookie"), null);
    assert.strictEqual(await res.text(), renderPage(stub, "home", { runId, siteKey }));
  });

  await t.test("nested page renders", async () => {
    const res = await fetch(base + `/r/${siteKey}/post/482`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(await res.text(), renderPage(stub, "post", { runId, siteKey }));
  });

  await t.test("missing trailing slash redirects to the home page", async () => {
    const res = await fetch(base + `/r/${siteKey}?a=1`, { redirect: "manual" });
    assert.strictEqual(res.status, 301);
    assert.strictEqual(res.headers.get("location"), `/r/${siteKey}/?a=1`);
  });

  await t.test("unknown page is 404", async () => {
    for (const page of ["/nope", "/post/483", "/post/", "/../secret.json"]) {
      const res = await fetch(base + `/r/${siteKey}${page}`);
      assert.strictEqual(res.status, 404, page);
    }
  });

  await t.test("an unlisted page is served at its query address, in any param order", async () => {
    const want = renderPage(stub, "event-7", { runId, siteKey });
    for (const query of ["?basket=2&event=7", "?event=7&basket=2", "?basket=%32&event=7"]) {
      const res = await fetch(base + `/r/${siteKey}/event${query}`);
      assert.strictEqual(res.status, 200, query);
      assert.strictEqual(res.headers.get("cache-control"), "no-store");
      assert.strictEqual(res.headers.get("content-security-policy"), "frame-ancestors http://game.example");
      assert.strictEqual(await res.text(), want, query);
    }
  });

  await t.test("a query no page has falls back to the same path without one", async () => {
    for (const page of ["/post/482?ref=x", "/post/482?", "/?basket=2&event=7"]) {
      const res = await fetch(base + `/r/${siteKey}${page}`);
      assert.strictEqual(res.status, 200, page);
      const pageId = page.startsWith("/post") ? "post" : "home";
      assert.strictEqual(await res.text(), renderPage(stub, pageId, { runId, siteKey }), page);
    }
  });

  await t.test("a page's cookies are set for this run's site only", async () => {
    const res = await fetch(base + `/r/${siteKey}/session?id=1`);
    assert.strictEqual(res.status, 200);
    const [session, entry] = res.headers.getSetCookie();
    const [want1, want2] = renderCookies(stub, "session-1", { runId, siteKey });
    // The story's expiry is already past, so the browser gets a session cookie.
    assert.strictEqual(session, `ch_session=${want1.value}; Path=/r/${siteKey}/; SameSite=Lax`);
    // A future expiry is sent as is. Neither is HttpOnly: the page may read them.
    assert.strictEqual(entry, `ch_entry=${want2.value}; Path=/r/${siteKey}/door; Expires=Thu, 31 Dec 2099 23:59:59 GMT; SameSite=Lax`);
    // Pages that set no cookies send none.
    assert.deepStrictEqual((await fetch(base + `/r/${siteKey}/`)).headers.getSetCookie(), []);
  });

  await t.test("a query page without a plain fallback is 404", async () => {
    for (const page of ["/event", "/event?", "/event?basket=2", "/event?basket=2&event=8", "/event-7", "/event-7.html"]) {
      const res = await fetch(base + `/r/${siteKey}${page}`);
      assert.strictEqual(res.status, 404, page);
      assert.strictEqual(await res.text(), "Page not found.");
    }
  });
});
