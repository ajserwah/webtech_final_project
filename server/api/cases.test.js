// Tests for the case list and case file routes, and the unlock rule
// (case N opens once case N-1 is closed).
const test = require("node:test");
const assert = require("node:assert");
const { SKIP_DB, startApp, loadTestCases, client, fixture, shape, uniqueEmail } = require("./app-for-tests");
const { lockedBy } = require("./cases");

// The stub case (number 99) plus two copies numbered 100 and 101, so the
// unlock chain can be tested without real case packages.
function chainCases() {
  const cases = loadTestCases();
  const base = cases.get("_test");
  for (const [id, number] of [["_test2", 100], ["_test3", 101]]) {
    cases.set(id, { ...base, public: { ...base.public, id, number, title: `Test case ${number}.` } });
  }
  return cases;
}

// --- No database needed ---

test("lockedBy: lowest case is open, the rest need the previous case closed", () => {
  const cases = chainCases();
  assert.strictEqual(lockedBy(cases, "_test", new Set()), null);
  assert.strictEqual(lockedBy(cases, "_test2", new Set()).id, "_test");
  assert.strictEqual(lockedBy(cases, "_test3", new Set()).id, "_test2");
  assert.strictEqual(lockedBy(cases, "_test2", new Set(["_test"])), null);
  // Closing an earlier case doesn't skip ahead.
  assert.strictEqual(lockedBy(cases, "_test3", new Set(["_test"])).id, "_test2");
  assert.strictEqual(lockedBy(cases, "_test3", new Set(["_test2"])), null);
});

test("cases routes need a signed-in player", async (t) => {
  const api = client(await startApp(t));
  for (const urlPath of ["/cases", "/cases/_test"]) {
    const res = await api.call("GET", urlPath);
    assert.strictEqual(res.status, 401, urlPath);
    assert.strictEqual(res.body.error.code, "signedOut");
  }
});

// --- Database-backed ---

test("case list, case file and the unlock rule", { skip: SKIP_DB }, async (t) => {
  const db = require("../db/pool");
  const created = [];
  t.after(async () => {
    if (created.length) await db.query("DELETE FROM users WHERE email = ANY($1)", [created]);
    await db.getPool().end();
  });

  const cases = chainCases();
  const base = await startApp(t, { cases });
  async function signedInClient(label) {
    const api = client(base);
    const email = uniqueEmail(label);
    created.push(email);
    const res = await api.call("POST", "/auth/register", { displayName: label, email, password: "password123" });
    assert.strictEqual(res.status, 201);
    return api;
  }
  async function closeRun(api, caseId) {
    const res = await api.call("POST", `/cases/${caseId}/runs`, { mode: "story" });
    assert.strictEqual(res.status, 201);
    await db.query("UPDATE runs SET status = 'closed', closed_at = now() WHERE id = $1", [res.body.runId]);
  }

  const player = await signedInClient("player");
  const other = await signedInClient("other");

  await t.test("a new player sees only the first case open", async () => {
    const res = await player.call("GET", "/cases");
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("cases.list.ok")));
    assert.deepStrictEqual(res.body.cases, [
      { id: "_test", number: 99, concept: "html", theme: "night", locked: false, closed: false, title: "The test case." },
      { id: "_test2", number: 100, concept: "html", theme: "night", locked: true, closed: false, title: null },
      { id: "_test3", number: 101, concept: "html", theme: "night", locked: true, closed: false, title: null },
    ]);
  });

  await t.test("the open case file matches the fixture and holds no secrets", async () => {
    const res = await player.call("GET", "/cases/_test");
    assert.strictEqual(res.status, 200);
    // The stub case has no content notes and Case 1 (the fixture) has no
    // witnesses, so compare those arrays' types, not their items.
    assert.ok(Array.isArray(res.body.contentNotes));
    assert.ok(Array.isArray(fixture("cases.get.ok").witnesses));
    const witness = { name: "", role: "", statement: "" };
    const withNotes = (body) => shape({ ...body, contentNotes: ["note"], witnesses: [witness] });
    assert.deepStrictEqual(withNotes(res.body), withNotes(fixture("cases.get.ok")));
    assert.deepStrictEqual(res.body, cases.get("_test").public);
    const text = JSON.stringify(res.body);
    const secret = cases.get("_test").secret;
    for (const key of ["culprit", "requiredClues", "notebookText", "amaReaction", "hints"]) {
      assert.ok(!text.includes(`"${key}"`), key);
    }
    for (const clue of secret.clues) assert.ok(!text.includes(clue.notebookText), clue.id);
  });

  await t.test("a locked case file is 403 locked, an unknown one 404 noCase", async () => {
    const locked = await player.call("GET", "/cases/_test2");
    assert.strictEqual(locked.status, 403);
    assert.deepStrictEqual(shape(locked.body), shape(fixture("cases.get.locked")));
    assert.deepStrictEqual(locked.body, { error: { code: "locked", message: "Close case 99 to unlock." } });

    const later = await player.call("GET", "/cases/_test3");
    assert.strictEqual(later.body.error.message, "Close case 100 to unlock.");

    const unknown = await player.call("GET", "/cases/case-404");
    assert.strictEqual(unknown.status, 404);
    assert.deepStrictEqual(unknown.body, fixture("runs.create.noCase"));
  });

  await t.test("starting a run of a locked case is 403 locked", async () => {
    const res = await player.call("POST", "/cases/_test2/runs", { mode: "story" });
    assert.strictEqual(res.status, 403);
    assert.deepStrictEqual(res.body, { error: { code: "locked", message: "Close case 99 to unlock." } });
    const { rows } = await db.query(
      "SELECT count(*)::int AS count FROM runs r JOIN users u ON u.id = r.user_id WHERE u.email = $1 AND r.case_id = '_test2'",
      [created[0]],
    );
    assert.strictEqual(rows[0].count, 0);
  });

  await t.test("an active run doesn't unlock the next case", async () => {
    const res = await player.call("POST", "/cases/_test/runs", { mode: "story" });
    assert.strictEqual(res.status, 201);
    const next = await player.call("GET", "/cases/_test2");
    assert.strictEqual(next.status, 403);
  });

  await t.test("closing a case unlocks the next one only", async () => {
    await closeRun(player, "_test");

    const list = await player.call("GET", "/cases");
    assert.deepStrictEqual(
      list.body.cases.map((c) => [c.id, c.locked, c.closed, c.title]),
      [
        ["_test", false, true, "The test case."],
        ["_test2", false, false, "Test case 100."],
        ["_test3", true, false, null],
      ],
    );

    const file = await player.call("GET", "/cases/_test2");
    assert.strictEqual(file.status, 200);
    assert.strictEqual(file.body.id, "_test2");
    const run = await player.call("POST", "/cases/_test2/runs", { mode: "story" });
    assert.strictEqual(run.status, 201);
    assert.strictEqual((await player.call("POST", "/cases/_test3/runs")).status, 403);
  });

  await t.test("progress is per player", async () => {
    const list = await other.call("GET", "/cases");
    assert.deepStrictEqual(list.body.cases.map((c) => c.locked), [false, true, true]);
    assert.strictEqual((await other.call("GET", "/cases/_test2")).status, 403);
  });
});
