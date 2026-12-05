// Tests for the Toolkit's Source and Cookies routes: they must return exactly
// what the case site serves for this run, find pages by address, and never
// give away an unlisted page by id.
const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const { SKIP_DB, startApp, loadTestCases, client, fixture, shape, uniqueEmail } = require("./app-for-tests");

// tokens.js reads TOKEN_SECRET on first use.
if (!process.env.TOKEN_SECRET) process.env.TOKEN_SECRET = "test-token-secret";
const { renderPage, renderCookies } = require("../sites/render");

// --- No database needed ---

test("the source tab needs a signed-in player", async (t) => {
  const api = client(await startApp(t));
  const res = await api.call("GET", "/runs/r_whatever/source/home");
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error.code, "signedOut");
});

test("the source tab by path needs a signed-in player", async (t) => {
  const api = client(await startApp(t));
  const res = await api.call("GET", "/runs/r_whatever/source?path=%2F");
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
  app.locals.cases = loadTestCases();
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
    assert.ok(res.body.html.includes('<script src="/reporter.js" data-page="post" defer></script></head>'));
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

  await t.test("an unlisted page can't be fetched by id", async () => {
    const run = await newRun(owner);
    const res = await getSource(owner, run.runId, "event-7");
    assert.strictEqual(res.status, 404);
    assert.deepStrictEqual(res.body, fixture("source.get.noPage"));
  });

  // --- By path ---

  function bySource(api, runId, pagePath) {
    const query = pagePath === undefined ? "" : `?path=${encodeURIComponent(pagePath)}`;
    return api.call("GET", `/runs/${runId}/source${query}`);
  }

  await t.test("by path: an unlisted page, byte-identical to the case site", async () => {
    const run = await newRun(owner);
    // As typed, reordered, and as a GET form would encode it.
    for (const asked of ["/event?basket=2&event=7", "/event?event=7&basket=2", "/event?basket=%32&event=7#top"]) {
      const res = await bySource(owner, run.runId, asked);
      assert.strictEqual(res.status, 200, asked);
      assert.deepStrictEqual(shape(res.body), shape(fixture("source.byPath.ok")));
      assert.deepStrictEqual(res.body, {
        pageId: "event-7",
        path: "/event?basket=2&event=7",
        html: renderPage(cases.get("_test"), "event-7", run),
      });
      const served = await fetch(`${base}/r/${run.siteKey}${asked.split("#")[0]}`);
      assert.strictEqual(served.status, 200);
      assert.strictEqual(res.body.html, await served.text(), asked);
    }
  });

  await t.test("by path: listed pages, same as by id", async () => {
    const run = await newRun(owner);
    for (const [pageId, asked] of [["home", "/"], ["post", "/post/482"], ["home", "/index"]]) {
      const res = await bySource(owner, run.runId, asked);
      assert.strictEqual(res.status, 200, asked);
      assert.deepStrictEqual(res.body, (await getSource(owner, run.runId, pageId)).body, asked);
    }
  });

  await t.test("by path: falls back to the page without a query", async () => {
    const run = await newRun(owner);
    const res = await bySource(owner, run.runId, "/post/482?ref=x");
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.pageId, "post");
    assert.strictEqual(res.body.path, "/post/482");
    const served = await fetch(`${base}/r/${run.siteKey}/post/482?ref=x`);
    assert.strictEqual(res.body.html, await served.text());
  });

  await t.test("by path: sent with Cache-Control: no-store", async () => {
    const run = await newRun(owner);
    const res = await fetch(`${base}/api/runs/${run.runId}/source?path=%2F`, { headers: { Cookie: owner.cookie } });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get("cache-control"), "no-store");
  });

  await t.test("by path: no such page is 404 noPage", async () => {
    const run = await newRun(owner);
    for (const asked of ["/nope", "/event", "/event?basket=2", "/event-7", "/../secret.json", "/post/%ZZ"]) {
      const res = await bySource(owner, run.runId, asked);
      assert.strictEqual(res.status, 404, asked);
      assert.deepStrictEqual(res.body, fixture("source.byPath.noPage"));
    }
  });

  await t.test("by path: a missing or relative path is 400 badBody", async () => {
    const run = await newRun(owner);
    const asks = [
      `/runs/${run.runId}/source`,
      `/runs/${run.runId}/source?path=`,
      `/runs/${run.runId}/source?path=post%2F482`,
      `/runs/${run.runId}/source?path=%2F&path=%2Fpost%2F482`,
    ];
    for (const ask of asks) {
      const res = await owner.call("GET", ask);
      assert.strictEqual(res.status, 400, ask);
      assert.strictEqual(res.body.error.code, "badBody", ask);
    }
  });

  await t.test("by path: someone else's run and an unknown run are 404 noRun", async () => {
    const run = await newRun(owner);
    const theirs = await bySource(other, run.runId, "/");
    const unknown = await bySource(owner, "r_0000000000000000", "/");
    for (const res of [theirs, unknown]) {
      assert.strictEqual(res.status, 404);
      assert.deepStrictEqual(res.body, fixture("runs.get.noRun"));
    }
  });

  await t.test("by path: signed out is 401", async () => {
    const run = await newRun(owner);
    const res = await client(base).call("GET", `/runs/${run.runId}/source?path=%2F`);
    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.body.error.code, "signedOut");
  });
  // --- Cookie jar ---

  function byCookies(api, runId, pagePath) {
    return api.call("GET", `/runs/${runId}/cookies?path=${encodeURIComponent(pagePath)}`);
  }

  await t.test("cookies: the page's cookies with the story's expiry, as the case site sets them", async () => {
    const run = await newRun(owner);
    const res = await byCookies(owner, run.runId, "/session?id=1");
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("cookies.byPath.ok")));
    const cookies = renderCookies(cases.get("_test"), "session-1", run);
    assert.deepStrictEqual(res.body, { pageId: "session-1", path: "/session?id=1", cookies });
    const served = await fetch(`${base}/r/${run.siteKey}/session?id=1`);
    assert.ok(served.headers.getSetCookie()[0].startsWith(`ch_session=${cookies[0].value};`));
  });

  await t.test("cookies: a page that sets none gives an empty list", async () => {
    const run = await newRun(owner);
    const res = await byCookies(owner, run.runId, "/post/482?ref=x");
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, { pageId: "post", path: "/post/482", cookies: [] });
  });

  await t.test("cookies: no such page is 404 noPage, a bad path 400", async () => {
    const run = await newRun(owner);
    const missing = await byCookies(owner, run.runId, "/nope");
    assert.strictEqual(missing.status, 404);
    assert.deepStrictEqual(missing.body, fixture("cookies.byPath.noPage"));
    assert.strictEqual((await owner.call("GET", `/runs/${run.runId}/cookies`)).status, 400);
    assert.strictEqual((await byCookies(other, run.runId, "/session?id=1")).status, 404);
  });
});
