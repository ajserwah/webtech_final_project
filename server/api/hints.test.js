// Tests for POST /runs/:runId/hints: which clue a hint points at, hint levels
// and their costs, running out, and two requests at once.
const test = require("node:test");
const assert = require("node:assert");
const { SKIP_DB, startApp, client, fixture, shape, uniqueEmail } = require("./app-for-tests");
const { hintCost, nextHintClue } = require("./hints");

// --- No database needed ---

test("hint cost: level 1 free, level 2 costs 5, level 3+ costs 10", () => {
  assert.strictEqual(hintCost(1), 0);
  assert.strictEqual(hintCost(2), 5);
  assert.strictEqual(hintCost(3), 10);
  assert.strictEqual(hintCost(7), 10);
});

test("next hint clue: required clues first, then the others", () => {
  const secret = {
    requiredClues: ["B", "A"],
    clues: [{ id: "A" }, { id: "X" }, { id: "B" }],
  };
  assert.strictEqual(nextHintClue(secret, new Set()).id, "B");
  assert.strictEqual(nextHintClue(secret, new Set(["B"])).id, "A");
  assert.strictEqual(nextHintClue(secret, new Set(["A", "B"])).id, "X");
  assert.strictEqual(nextHintClue(secret, new Set(["A", "B", "X"])), null);
});

test("hints need a signed-in player", async (t) => {
  const api = client(await startApp(t));
  const res = await api.call("POST", "/runs/r_whatever/hints");
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error.code, "signedOut");
});

// --- Database-backed ---

test("next hint", { skip: SKIP_DB }, async (t) => {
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
  function nextHint(api, runId) {
    return api.call("POST", `/runs/${runId}/hints`);
  }
  async function hintRows(runId) {
    const { rows } = await db.query(
      "SELECT clue_id, level FROM hints_used WHERE run_id = $1 ORDER BY used_at, level",
      [runId],
    );
    return rows;
  }
  function findClue(runId, clueId) {
    return db.query("INSERT INTO found_clues (run_id, clue_id) VALUES ($1, $2)", [runId, clueId]);
  }

  const owner = await signedInClient("owner");
  const other = await signedInClient("other");

  await t.test("hints walk the first required clue, then stop with noMoreHints", async () => {
    const runId = await newRun(owner);

    const first = await nextHint(owner, runId);
    assert.strictEqual(first.status, 200);
    assert.deepStrictEqual(shape(first.body), shape(fixture("hints.next.ok")));
    assert.deepStrictEqual(first.body, { level: 1, text: "Look at the page source.", cost: 0 });
    assert.deepStrictEqual(await hintRows(runId), [{ clue_id: "C1", level: 1 }]);

    const second = await nextHint(owner, runId);
    assert.strictEqual(second.status, 200);
    assert.deepStrictEqual(second.body, { level: 2, text: "Search for <!--.", cost: 5 });

    // C1 has only two hints and is still not found.
    const third = await nextHint(owner, runId);
    assert.strictEqual(third.status, 409);
    assert.deepStrictEqual(third.body, fixture("hints.next.noMoreHints"));
    assert.deepStrictEqual(await hintRows(runId), [
      { clue_id: "C1", level: 1 },
      { clue_id: "C1", level: 2 },
    ]);
  });

  await t.test("after finding a clue, hints move to the next clue", async () => {
    const runId = await newRun(owner);
    await nextHint(owner, runId);
    await findClue(runId, "C1");

    const res = await nextHint(owner, runId);
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, { level: 1, text: "Images have hidden descriptions.", cost: 0 });
    assert.deepStrictEqual((await hintRows(runId)).at(-1), { clue_id: "C2", level: 1 });

    await findClue(runId, "C2");
    const done = await nextHint(owner, runId);
    assert.strictEqual(done.status, 409);
    assert.strictEqual(done.body.error.code, "noMoreHints");
  });

  await t.test("two requests at once get levels 1 and 2, not 1 and 1", async () => {
    const runId = await newRun(owner);
    const results = await Promise.all([nextHint(owner, runId), nextHint(owner, runId)]);
    for (const res of results) assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(results.map((res) => res.body.level).sort(), [1, 2]);
    assert.deepStrictEqual((await hintRows(runId)).map((row) => row.level), [1, 2]);
  });

  await t.test("someone else's run and an unknown run are 404 noRun", async () => {
    const runId = await newRun(owner);
    const theirs = await nextHint(other, runId);
    const unknown = await nextHint(owner, "r_0000000000000000");
    for (const res of [theirs, unknown]) {
      assert.strictEqual(res.status, 404);
      assert.deepStrictEqual(res.body, fixture("runs.get.noRun"));
    }
    assert.deepStrictEqual(await hintRows(runId), []);
  });

  await t.test("a closed run is 409 runClosed and records nothing", async () => {
    const runId = await newRun(owner);
    await db.query("UPDATE runs SET status = 'closed', closed_at = now() WHERE id = $1", [runId]);
    const res = await nextHint(owner, runId);
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, "runClosed");
    assert.deepStrictEqual(await hintRows(runId), []);
  });
});
