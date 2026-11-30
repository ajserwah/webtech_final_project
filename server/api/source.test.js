const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const express = require("express");
const { SKIP_DB, startApp, client, fixture, shape, uniqueEmail } = require("./app-for-tests");
const { loadCases } = require("../engine/cases");

// tokens.js reads TOKEN_SECRET on first use.
if (!process.env.TOKEN_SECRET) process.env.TOKEN_SECRET = "test-token-secret";
const { renderPage } = require("../sites/render");

// --- No database needed ---

test("the source tab needs a signed-in player", async (t) => {
  const api = client(await startApp(t));
  const res = await api.call("GET", "/runs/r_whatever/source/home");
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error.code, "signedOut");
});

// --- Database-backed ---

// The game API and the case sites in one app, so the test can compare the
// source tab with what the case site actually serves.
async function startGameAndSites(t) {
  const { createSession } = require("./session");
  const api = require("./index");
  const sites = require("../sites/index");
  const app = express();
  app.locals.cases = loadCases(path.join(__dirname, "..", "..", "cases"), { includeUnderscore: true });
  app.use(sites);
  app.use(createSession({ SESSION_SECRET: "test-secret" }));
  app.use("/api", api);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  return { base: "http://127.0.0.1:" + server.address().port, cases: app.locals.cases };
}

test("source tab", { skip: SKIP_DB }, async (t) => {
  const db = require("../db/pool");
  const created = [];
  t.after(async () => {
    if (created.length) await db.query("DELETE FROM users WHERE email = ANY($1)", [created]);
    await db.getPool().end();
  });

  const { base, cases } = await startGameAndSites(t);
  async function signedInClient(label) {
    const api = client(base);
    const email = uniqueEmail(label);
    created.push(email);
    const res = await api.call("POST", "/auth/register", { displayName: label, email, password: "password123" });
    assert.strictEqual(res.status, 201);
    return api;
  }
  async function newRun(api) {
    const res = await api.call("POST", "/cases/_test/runs", { mode: "story" });
    assert.strictEqual(res.status, 201);
    const siteKey = new URL(res.body.siteBase).pathname.split("/")[2];
    return { runId: res.body.runId, siteKey };
  }
  function getSource(api, runId, pageId) {
    return api.call("GET", `/runs/${runId}/source/${pageId}`);
  }

  const owner = await signedInClient("owner");
  const other = await signedInClient("other");

  await t.test("own run: exactly the fixture keys and renderPage's output", async () => {
    const run = await newRun(owner);
    const res = await getSource(owner, run.runId, "post");
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("source.get.ok")));
    assert.deepStrictEqual(res.body, {
      pageId: "post",
      path: "/post/482",
      html: renderPage(cases.get("_test"), "post", run),
    });
    assert.ok(res.body.html.includes('<script src="/reporter.js" defer></script></head>'));
    assert.ok(res.body.html.includes(`src="/r/${run.siteKey}/img/photo.png"`));
  });

  await t.test("byte-identical to what the case site serves", async () => {
    const run = await newRun(owner);
    for (const [pageId, pagePath] of [["home", "/"], ["post", "/post/482"]]) {
      const res = await getSource(owner, run.runId, pageId);
      assert.strictEqual(res.status, 200);
      const served = await fetch(`${base}/r/${run.siteKey}${pagePath}`);
      assert.strictEqual(served.status, 200);
      assert.strictEqual(res.body.html, await served.text(), pageId);
    }
  });

  await t.test("different runs get different html", async () => {
    const a = await newRun(owner);
    const b = await newRun(owner);
    const resA = await getSource(owner, a.runId, "home");
    const resB = await getSource(owner, b.runId, "home");
    assert.strictEqual(resA.status, 200);
    assert.strictEqual(resB.status, 200);
    assert.notStrictEqual(resA.body.html, resB.body.html);
  });

  await t.test("sent with Cache-Control: no-store", async () => {
    const run = await newRun(owner);
    const res = await fetch(`${base}/api/runs/${run.runId}/source/home`, { headers: { Cookie: owner.cookie } });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get("cache-control"), "no-store");
  });

  await t.test("an unknown page is 404 noPage", async () => {
    const run = await newRun(owner);
    for (const pageId of ["nope", "index", "__proto__"]) {
      const res = await getSource(owner, run.runId, pageId);
      assert.strictEqual(res.status, 404, pageId);
      assert.deepStrictEqual(res.body, fixture("source.get.noPage"));
    }
  });

  await t.test("someone else's run and an unknown run are 404 noRun", async () => {
    const run = await newRun(owner);
    const theirs = await getSource(other, run.runId, "home");
    const unknown = await getSource(owner, "r_0000000000000000", "home");
    for (const res of [theirs, unknown]) {
      assert.strictEqual(res.status, 404);
      assert.deepStrictEqual(res.body, fixture("runs.get.noRun"));
    }
  });

  await t.test("a closed run can still be read", async () => {
    const run = await newRun(owner);
    await db.query("UPDATE runs SET status = 'closed', closed_at = now() WHERE id = $1", [run.runId]);
    const res = await getSource(owner, run.runId, "home");
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.html, renderPage(cases.get("_test"), "home", run));
  });
});
