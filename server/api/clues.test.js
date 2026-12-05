// Tests for POST /runs/:runId/clues: right tokens, decoys, typos, repeats,
// closed runs and the per-run rate limit.
const test = require("node:test");
const assert = require("node:assert");
const { SKIP_DB, startApp, client, fixture, shape, uniqueEmail } = require("./app-for-tests");

// tokens.js reads TOKEN_SECRET on first use.
if (!process.env.TOKEN_SECRET) process.env.TOKEN_SECRET = "test-token-secret";
const tokens = require("../engine/tokens");

// --- No database needed ---

test("saving a clue needs a signed-in player", async (t) => {
  const api = client(await startApp(t));
  const res = await api.call("POST", "/runs/r_whatever/clues", { token: "ABCDEFGH" });
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error.code, "signedOut");
});

// --- Database-backed ---

test("save a clue", { skip: SKIP_DB }, async (t) => {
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
  async function newRun(api) {
    const res = await api.call("POST", "/cases/_test/runs", { mode: "story" });
    assert.strictEqual(res.status, 201);
    return res.body.runId;
  }
  function saveClue(api, runId, body) {
    return api.call("POST", `/runs/${runId}/clues`, body);
  }

  const owner = await signedInClient("owner");
  const other = await signedInClient("other");

  await t.test("a correct token is 200 with exactly the fixture keys", async () => {
    const runId = await newRun(owner);
    const res = await saveClue(owner, runId, { token: tokens.token(runId, "C1") });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("clues.save.ok")));
    assert.deepStrictEqual(res.body, {
      clueId: "C1",
      notebookText: "A comment in the home page source mentions Ben.",
      amaReaction: "A note left in the source. Careless.",
    });
  });

  await t.test("tokens are case-insensitive and trimmed", async () => {
    const runId = await newRun(owner);
    const res = await saveClue(owner, runId, { token: "  " + tokens.token(runId, "C2").toLowerCase() + " " });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.clueId, "C2");
  });

  await t.test("saving the same token twice is safe and stores one row", async () => {
    const runId = await newRun(owner);
    const token = tokens.token(runId, "C1");
    const first = await saveClue(owner, runId, { token });
    const second = await saveClue(owner, runId, { token });
    assert.strictEqual(first.status, 200);
    assert.strictEqual(second.status, 200);
    assert.deepStrictEqual(second.body, first.body);
    const { rows } = await db.query("SELECT clue_id FROM found_clues WHERE run_id = $1", [runId]);
    assert.deepStrictEqual(rows, [{ clue_id: "C1" }]);
  });

  await t.test("decoys, other runs' tokens and garbage are 422 notEvidence", async () => {
    const runId = await newRun(owner);
    const otherRunId = await newRun(owner);
    for (const token of [
      tokens.decoy(runId, 0),
      tokens.decoy(runId, 1),
      tokens.token(otherRunId, "C1"),
      tokens.token(runId, "C99"),
      "nonsense",
      "x".repeat(500),
    ]) {
      const res = await saveClue(owner, runId, { token });
      assert.strictEqual(res.status, 422, token);
      assert.deepStrictEqual(res.body, fixture("clues.save.notEvidence"));
    }
    const { rows } = await db.query("SELECT count(*)::int AS n FROM found_clues WHERE run_id = $1", [runId]);
    assert.strictEqual(rows[0].n, 0);
  });

  await t.test("someone else's run and an unknown run are 404 noRun", async () => {
    const runId = await newRun(owner);
    const theirs = await saveClue(other, runId, { token: tokens.token(runId, "C1") });
    const unknown = await saveClue(owner, "r_0000000000000000", { token: "ABCDEFGH" });
    for (const res of [theirs, unknown]) {
      assert.strictEqual(res.status, 404);
      assert.deepStrictEqual(res.body, fixture("runs.get.noRun"));
    }
    const { rows } = await db.query("SELECT count(*)::int AS n FROM found_clues WHERE run_id = $1", [runId]);
    assert.strictEqual(rows[0].n, 0);
  });

  await t.test("a bad body is 400 badBody", async () => {
    const runId = await newRun(owner);
    for (const body of [undefined, {}, { token: "" }, { token: 12345678 }, { token: "ABCDEFGH", clueId: "C1" }]) {
      const res = await saveClue(owner, runId, body);
      assert.strictEqual(res.status, 400, JSON.stringify(body));
      assert.strictEqual(res.body.error.code, "badBody");
    }
  });

  await t.test("a closed run is 409 runClosed", async () => {
    const runId = await newRun(owner);
    await db.query("UPDATE runs SET status = 'closed', closed_at = now() WHERE id = $1", [runId]);
    const res = await saveClue(owner, runId, { token: tokens.token(runId, "C1") });
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, "runClosed");
  });

  await t.test("the 11th attempt in a minute is 429 rateLimited", async () => {
    const runId = await newRun(owner);
    for (let i = 0; i < 9; i++) {
      const res = await saveClue(owner, runId, { token: "WRONG" + i });
      assert.strictEqual(res.status, 422);
    }
    // Right answers count too.
    const tenth = await saveClue(owner, runId, { token: tokens.token(runId, "C1") });
    assert.strictEqual(tenth.status, 200);

    const res = await fetch(`${base}/api/runs/${runId}/clues`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: owner.cookie },
      body: JSON.stringify({ token: tokens.token(runId, "C2") }),
    });
    assert.strictEqual(res.status, 429);
    assert.deepStrictEqual(await res.json(), fixture("clues.save.rateLimited"));
    const retryAfter = Number(res.headers.get("retry-after"));
    assert.ok(retryAfter >= 1 && retryAfter <= 60, String(retryAfter));

    // The limit is per run: another run of the same player is unaffected.
    const fresh = await newRun(owner);
    const ok = await saveClue(owner, fresh, { token: tokens.token(fresh, "C2") });
    assert.strictEqual(ok.status, 200);
  });
});
