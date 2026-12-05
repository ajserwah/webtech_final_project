// Tests for starting a run (modes, locked cases) and loading it back.
const test = require("node:test");
const assert = require("node:assert");
const { SKIP_DB, startApp, client, fixture, shape, uniqueEmail } = require("./app-for-tests");

// --- No database needed ---

test("runs routes need a signed-in player", async (t) => {
  const api = client(await startApp(t));
  const create = await api.call("POST", "/cases/_test/runs", { mode: "story" });
  assert.strictEqual(create.status, 401);
  assert.strictEqual(create.body.error.code, "signedOut");
  const get = await api.call("GET", "/runs/r_whatever");
  assert.strictEqual(get.status, 401);
  assert.strictEqual(get.body.error.code, "signedOut");
});

// --- Database-backed ---

test("start and resume a run", { skip: SKIP_DB }, async (t) => {
  const db = require("../db/pool");
  const created = [];
  t.after(async () => {
    if (created.length) await db.query("DELETE FROM users WHERE email = ANY($1)", [created]);
    await db.getPool().end();
  });

  const base = await startApp(t);
  async function signedInClient(label) {
    const api = client(base);
    const email = uniqueEmail(label);
    created.push(email);
    const res = await api.call("POST", "/auth/register", { displayName: label, email, password: "password123" });
    assert.strictEqual(res.status, 201);
    return api;
  }

  const owner = await signedInClient("owner");
  const other = await signedInClient("other");
  const savedOrigin = process.env.SITES_ORIGIN;
  t.after(() => {
    if (savedOrigin === undefined) delete process.env.SITES_ORIGIN;
    else process.env.SITES_ORIGIN = savedOrigin;
  });

  let runId;
  let siteBase;

  await t.test("create defaults to story and matches the fixture", async () => {
    process.env.SITES_ORIGIN = "http://sites.example";
    const res = await owner.call("POST", "/cases/_test/runs");
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(shape(res.body), shape(fixture("runs.create.ok")));
    assert.match(res.body.runId, /^r_[0-9a-f]{16}$/);
    const match = /^http:\/\/sites\.example\/r\/([A-Za-z0-9_-]+)$/.exec(res.body.siteBase);
    assert.ok(match, res.body.siteBase);
    assert.ok(match[1].length >= 16);
    runId = res.body.runId;
    siteBase = res.body.siteBase;

    const { rows } = await db.query("SELECT mode, site_key FROM runs WHERE id = $1", [runId]);
    assert.strictEqual(rows[0].mode, "story");
    assert.strictEqual(rows[0].site_key, match[1]);
  });

  await t.test("siteBase defaults to localhost on PORT_SITES", async () => {
    delete process.env.SITES_ORIGIN;
    const res = await owner.call("POST", "/cases/_test/runs", { mode: "hard" });
    assert.strictEqual(res.status, 201);
    assert.match(res.body.siteBase, new RegExp(`^http://localhost:${process.env.PORT_SITES || 3001}/r/`));
  });

  await t.test("every run gets its own id and site key", async () => {
    const a = await owner.call("POST", "/cases/_test/runs", { mode: "timed" });
    const b = await owner.call("POST", "/cases/_test/runs", { mode: "timed" });
    assert.notStrictEqual(a.body.runId, b.body.runId);
    assert.notStrictEqual(a.body.siteBase, b.body.siteBase);
  });

  await t.test("bad mode is 400 badBody, unknown case is 404 noCase", async () => {
    for (const body of [{ mode: "easy" }, { mode: 1 }, { mode: "story", score: 100 }]) {
      const res = await owner.call("POST", "/cases/_test/runs", body);
      assert.strictEqual(res.status, 400, JSON.stringify(body));
      assert.strictEqual(res.body.error.code, "badBody");
    }
    const res = await owner.call("POST", "/cases/case-404/runs", { mode: "story" });
    assert.strictEqual(res.status, 404);
    assert.deepStrictEqual(res.body, fixture("runs.create.noCase"));
  });

  await t.test("a new run is empty and matches the fixture keys", async () => {
    process.env.SITES_ORIGIN = "http://sites.example";
    const res = await owner.call("GET", "/runs/" + runId);
    assert.strictEqual(res.status, 200);
    const { startedAt, ...rest } = res.body;
    assert.deepStrictEqual(rest, {
      runId,
      caseId: "_test",
      siteBase,
      mode: "story",
      status: "active",
      clues: [],
      links: [],
      hintsUsed: 0,
      score: null,
      closedAt: null,
      targetMinutes: null,
      scoreBreakdown: null,
    });
    assert.deepStrictEqual(Object.keys(res.body).sort(), Object.keys(fixture("runs.get.ok")).sort());

    // startedAt is the database's started_at, as an ISO time.
    const { rows } = await db.query("SELECT started_at FROM runs WHERE id = $1", [runId]);
    assert.strictEqual(startedAt, rows[0].started_at.toISOString());
  });

  await t.test("a timed run has a target from the case label (unknown label: 20)", async () => {
    const created = await owner.call("POST", "/cases/_test/runs", { mode: "timed" });
    const res = await owner.call("GET", "/runs/" + created.body.runId);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.mode, "timed");
    assert.strictEqual(res.body.targetMinutes, 20); // the stub's label is "Test"
    assert.match(res.body.startedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.strictEqual(res.body.closedAt, null);
    assert.strictEqual(res.body.scoreBreakdown, null);
  });

  await t.test("a closed run returns closedAt and its saved score breakdown", async () => {
    const created = await owner.call("POST", "/cases/_test/runs", { mode: "story" });
    const breakdown = { base: 100, hints: -5, wrongAccusations: -10, extraClues: 5, timeBonus: 0 };
    await db.query(
      "UPDATE runs SET status = 'closed', closed_at = now(), score = 90, score_breakdown = $2 WHERE id = $1",
      [created.body.runId, JSON.stringify(breakdown)],
    );
    const res = await owner.call("GET", "/runs/" + created.body.runId);
    assert.strictEqual(res.body.status, "closed");
    assert.strictEqual(res.body.score, 90);
    assert.deepStrictEqual(res.body.scoreBreakdown, breakdown);
    assert.ok(Date.parse(res.body.closedAt) >= Date.parse(res.body.startedAt));
  });

  await t.test("found clues, links and hints come back with notebook text", async () => {
    await db.query("INSERT INTO found_clues (run_id, clue_id, found_at) VALUES ($1, 'C1', '2026-11-21T10:02:11Z')", [runId]);
    await db.query("INSERT INTO links (run_id, clue_id, suspect_id) VALUES ($1, 'C1', 's-ben')", [runId]);
    await db.query("INSERT INTO hints_used (run_id, clue_id, level) VALUES ($1, 'C1', 1), ($1, 'C2', 1)", [runId]);

    const res = await owner.call("GET", "/runs/" + runId);
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("runs.get.ok")));
    assert.deepStrictEqual(res.body.clues, [
      {
        clueId: "C1",
        notebookText: "A comment in the home page source mentions Ben.",
        foundAt: "2026-11-21T10:02:11.000Z",
      },
    ]);
    assert.deepStrictEqual(res.body.links, [{ clueId: "C1", suspectId: "s-ben" }]);
    assert.strictEqual(res.body.hintsUsed, 2);
  });

  await t.test("someone else's run and an unknown run are both 404 noRun", async () => {
    const theirs = await other.call("GET", "/runs/" + runId);
    const unknown = await owner.call("GET", "/runs/r_0000000000000000");
    for (const res of [theirs, unknown]) {
      assert.strictEqual(res.status, 404);
      assert.deepStrictEqual(res.body, fixture("runs.get.noRun"));
    }
  });
});
