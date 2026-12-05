// Tests for POST /runs/:runId/accusation: the correct / noProof / wrong
// verdicts, Ama's lines, closing and scoring a run, and two accusations at
// once. Database tests need TEST_DATABASE_URL (see app-for-tests.js).
const test = require("node:test");
const assert = require("node:assert");
const { SKIP_DB, startApp, loadTestCases, client, fixture, shape, uniqueEmail } = require("./app-for-tests");
const { judge, accusationLine } = require("./accusation");

// --- No database needed ---

test("judge: wrong suspect, culprit without proof, culprit with every required clue", () => {
  const secret = { culprit: "s-ben", requiredClues: ["C1", "C2"] };
  assert.strictEqual(judge(secret, "s-ana", new Set(["C1", "C2"])), "wrong");
  assert.strictEqual(judge(secret, "s-ben", new Set()), "noProof");
  assert.strictEqual(judge(secret, "s-ben", new Set(["C1"])), "noProof");
  assert.strictEqual(judge(secret, "s-ben", new Set(["C1", "C2", "C3"])), "correct");
});

test("accusationLine: one wrong line for all, or one per suspect", () => {
  const shared = { accusation: { correct: "yes", noProof: "prove it", wrong: "no" } };
  assert.strictEqual(accusationLine(shared, "wrong", "s-ana"), "no");
  assert.strictEqual(accusationLine(shared, "noProof", "s-ben"), "prove it");
  const perSuspect = { accusation: { correct: "yes", noProof: "prove it", wrong: { "s-ana": "not Ana", "s-carl": "not Carl" } } };
  assert.strictEqual(accusationLine(perSuspect, "wrong", "s-ana"), "not Ana");
  assert.strictEqual(accusationLine(perSuspect, "wrong", "s-carl"), "not Carl");
  assert.strictEqual(accusationLine(perSuspect, "correct", "s-ben"), "yes");
});

test("accusing needs a signed-in player", async (t) => {
  const api = client(await startApp(t));
  const res = await api.call("POST", "/runs/r_whatever/accusation", { suspectId: "s-ben" });
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error.code, "signedOut");
});

// --- Database-backed ---

test("accusation", { skip: SKIP_DB }, async (t) => {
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
    const runId = res.body.runId;
    for (const clueId of ["C1", "C2"]) {
      await db.query("INSERT INTO found_clues (run_id, clue_id) VALUES ($1, $2)", [runId, clueId]);
    }
    return runId;
  }
  async function pinAll(api, runId, suspectId, clueIds = ["C1", "C2"]) {
    for (const clueId of clueIds) {
      const res = await api.call("PUT", `/runs/${runId}/links`, { clueId, suspectId });
      assert.strictEqual(res.status, 200);
    }
  }
  const accuse = (api, runId, body) => api.call("POST", `/runs/${runId}/accusation`, body);
  async function accusationRows(runId) {
    const { rows } = await db.query(
      "SELECT suspect_id, result FROM accusations WHERE run_id = $1 ORDER BY made_at",
      [runId],
    );
    return rows;
  }
  async function runRow(runId) {
    const { rows } = await db.query("SELECT status, score, closed_at FROM runs WHERE id = $1", [runId]);
    return rows[0];
  }

  const owner = await signedInClient("owner");
  const other = await signedInClient("other");

  await t.test("the culprit with every required clue pinned is correct and closes the run", async () => {
    const runId = await newRun(owner);
    await pinAll(owner, runId, "s-ben");

    const res = await accuse(owner, runId, { suspectId: "s-ben" });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("accusation.make.ok")));
    assert.deepStrictEqual(res.body, {
      result: "correct",
      line: "Case closed. Ben left his name all over the test forum.",
      score: 100,
      scoreBreakdown: { base: 100, hints: 0, wrongAccusations: 0, extraClues: 0, timeBonus: 0 },
      lessonCard: {
        title: "Hidden in plain sight",
        parts: [
          "HTML comments never show on the page, but anyone can read them in the source.",
          "Alt text describes an image for screen readers, and it is public too.",
        ],
      },
    });

    const row = await runRow(runId);
    assert.strictEqual(row.status, "closed");
    assert.strictEqual(row.score, 100);
    assert.ok(row.closed_at instanceof Date);
    assert.deepStrictEqual(await accusationRows(runId), [{ suspect_id: "s-ben", result: "correct" }]);

    const run = await owner.call("GET", `/runs/${runId}`);
    assert.strictEqual(run.body.status, "closed");
    assert.strictEqual(run.body.score, 100);
  });

  await t.test("the culprit without every required clue pinned is noProof and the run stays open", async () => {
    const runId = await newRun(owner);
    // C1 on Ben, C2 on the wrong suspect: still not proof.
    await pinAll(owner, runId, "s-ben", ["C1"]);
    await pinAll(owner, runId, "s-ana", ["C2"]);

    const res = await accuse(owner, runId, { suspectId: "s-ben" });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("accusation.make.noProof")));
    assert.deepStrictEqual(res.body, {
      result: "noProof",
      line: "Good instinct. Now prove it. Which clues in your notebook point to him?",
    });
    assert.deepStrictEqual(await runRow(runId), { status: "active", score: null, closed_at: null });
    assert.deepStrictEqual(await accusationRows(runId), [{ suspect_id: "s-ben", result: "noProof" }]);
  });

  await t.test("anyone else is wrong, even with clues pinned on them", async () => {
    const runId = await newRun(owner);
    await pinAll(owner, runId, "s-ana");

    const res = await accuse(owner, runId, { suspectId: "s-ana" });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("accusation.make.wrong")));
    assert.deepStrictEqual(res.body, {
      result: "wrong",
      line: "Not this time. Go back to your notebook and check whose account each clue really points to.",
    });
    assert.strictEqual((await runRow(runId)).status, "active");
    assert.deepStrictEqual(await accusationRows(runId), [{ suspect_id: "s-ana", result: "wrong" }]);
  });

  await t.test("hints used and earlier wrong accusations lower the score", async () => {
    const runId = await newRun(owner);
    await db.query(
      "INSERT INTO hints_used (run_id, clue_id, level) VALUES ($1, 'C1', 1), ($1, 'C1', 2)",
      [runId],
    );
    await accuse(owner, runId, { suspectId: "s-ana" }); // wrong: -10
    await accuse(owner, runId, { suspectId: "s-ben" }); // noProof: free
    await pinAll(owner, runId, "s-ben");

    const res = await accuse(owner, runId, { suspectId: "s-ben" });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.result, "correct");
    assert.strictEqual(res.body.score, 85); // 100 - 0 - 5 - 10
    assert.deepStrictEqual(res.body.scoreBreakdown, {
      base: 100, hints: -5, wrongAccusations: -10, extraClues: 0, timeBonus: 0,
    });
    assert.strictEqual((await runRow(runId)).score, 85);
    assert.deepStrictEqual((await accusationRows(runId)).map((row) => row.result), ["wrong", "noProof", "correct"]);
  });

  await t.test("two correct accusations at once close and score the run once", async () => {
    const runId = await newRun(owner);
    await pinAll(owner, runId, "s-ben");

    const results = await Promise.all([
      accuse(owner, runId, { suspectId: "s-ben" }),
      accuse(owner, runId, { suspectId: "s-ben" }),
    ]);
    assert.deepStrictEqual(results.map((res) => res.status).sort(), [200, 409]);
    const loser = results.find((res) => res.status === 409);
    assert.strictEqual(loser.body.error.code, "runClosed");
    assert.deepStrictEqual(await accusationRows(runId), [{ suspect_id: "s-ben", result: "correct" }]);
  });

  await t.test("a closed run is 409 runClosed and records nothing", async () => {
    const runId = await newRun(owner);
    await pinAll(owner, runId, "s-ben");
    await accuse(owner, runId, { suspectId: "s-ben" });

    for (const suspectId of ["s-ben", "s-ana"]) {
      const res = await accuse(owner, runId, { suspectId });
      assert.strictEqual(res.status, 409);
      assert.deepStrictEqual(res.body.error, {
        code: "runClosed",
        message: "This case is closed. Start a new run to keep playing.",
      });
    }
    assert.strictEqual((await accusationRows(runId)).length, 1);
    assert.strictEqual((await runRow(runId)).score, 100);
  });

  await t.test("an unknown suspect is 422 noSuspect and records nothing", async () => {
    const runId = await newRun(owner);
    const res = await accuse(owner, runId, { suspectId: "s-nobody" });
    assert.strictEqual(res.status, 422);
    assert.deepStrictEqual(res.body, fixture("accusation.make.noSuspect"));
    assert.deepStrictEqual(await accusationRows(runId), []);
  });

  await t.test("someone else's run and an unknown run are 404 noRun", async () => {
    const runId = await newRun(owner);
    await pinAll(owner, runId, "s-ben");
    for (const res of [
      await accuse(other, runId, { suspectId: "s-ben" }),
      await accuse(owner, "r_0000000000000000", { suspectId: "s-ben" }),
    ]) {
      assert.strictEqual(res.status, 404);
      assert.deepStrictEqual(res.body, fixture("runs.get.noRun"));
    }
    assert.deepStrictEqual(await accusationRows(runId), []);
    assert.strictEqual((await runRow(runId)).status, "active");
  });

  await t.test("a bad body is 400 badBody, and the client can't send a score", async () => {
    const runId = await newRun(owner);
    await pinAll(owner, runId, "s-ben");
    for (const body of [
      undefined,
      {},
      { suspectId: "" },
      { suspectId: 7 },
      { suspectId: "s-ben", score: 100 },
      { suspectId: "s-ben", extra: true },
    ]) {
      const res = await accuse(owner, runId, body);
      assert.strictEqual(res.status, 400, JSON.stringify(body));
      assert.strictEqual(res.body.error.code, "badBody");
    }
    assert.deepStrictEqual(await accusationRows(runId), []);
    assert.strictEqual((await runRow(runId)).status, "active");
  });

  await t.test("a case can give each wrong suspect their own line", async (st) => {
    // The stub with a third suspect and a wrong line per non-culprit.
    const cases = loadTestCases();
    const stub = cases.get("_test");
    const lines = { "s-ana": "Ana was moderating all night. Look again.", "s-carl": "Carl only lurks. Look again." };
    cases.set("_test", {
      ...stub,
      public: {
        ...stub.public,
        suspects: [...stub.public.suspects, { id: "s-carl", name: "Carl", handle: "@carl", role: "Member" }],
      },
      secret: { ...stub.secret, accusation: { ...stub.secret.accusation, wrong: lines } },
    });
    const perSuspectBase = await startApp(st, { cases });
    const api = client(perSuspectBase);
    const email = uniqueEmail("lines");
    created.push(email);
    const reg = await api.call("POST", "/auth/register", { displayName: "lines", email, password: "password123" });
    assert.strictEqual(reg.status, 201);

    const runId = await newRun(api);
    for (const suspectId of ["s-ana", "s-carl"]) {
      const res = await accuse(api, runId, { suspectId });
      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(shape(res.body), shape(fixture("accusation.make.wrong")));
      assert.deepStrictEqual(res.body, { result: "wrong", line: lines[suspectId] });
    }
    // The culprit still gets the shared noProof line.
    const res = await accuse(api, runId, { suspectId: "s-ben" });
    assert.deepStrictEqual(res.body, {
      result: "noProof",
      line: "Good instinct. Now prove it. Which clues in your notebook point to him?",
    });
    assert.deepStrictEqual((await accusationRows(runId)).map((row) => row.result), ["wrong", "wrong", "noProof"]);
  });

  // The stub as an Easy case (15-minute target) with a bonus clue C3 that
  // isn't required, on its own app. Returns a signed-in client for it.
  async function bonusCaseClient(st, label) {
    const cases = loadTestCases();
    const stub = cases.get("_test");
    const bonus = { ...stub.secret.clues[1], id: "C3", notebookText: "A bonus clue." };
    cases.set("_test", {
      ...stub,
      public: { ...stub.public, label: "Easy" },
      secret: { ...stub.secret, clues: [...stub.secret.clues, bonus] },
    });
    const api = client(await startApp(st, { cases }));
    const email = uniqueEmail(label);
    created.push(email);
    const reg = await api.call("POST", "/auth/register", { displayName: label, email, password: "password123" });
    assert.strictEqual(reg.status, 201);
    return api;
  }
  async function newTimedRun(api, secondsAgo) {
    const res = await api.call("POST", "/cases/_test/runs", { mode: "timed" });
    assert.strictEqual(res.status, 201);
    const runId = res.body.runId;
    // Pretend the run started a while ago, on the database's clock.
    await db.query("UPDATE runs SET started_at = now() - make_interval(secs => $2) WHERE id = $1", [runId, secondsAgo]);
    for (const clueId of ["C1", "C2"]) {
      await db.query("INSERT INTO found_clues (run_id, clue_id) VALUES ($1, $2)", [runId, clueId]);
    }
    return runId;
  }

  await t.test("timed run under target: +1 per full minute left, +5 per extra clue", async (st) => {
    const api = await bonusCaseClient(st, "timed-under");
    const runId = await newTimedRun(api, 9 * 60 + 30); // 9m30s on a 15-minute target
    await db.query("INSERT INTO found_clues (run_id, clue_id) VALUES ($1, 'C3')", [runId]); // found, not pinned
    await pinAll(api, runId, "s-ben");

    const res = await accuse(api, runId, { suspectId: "s-ben" });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.result, "correct");
    // 5m30s left: 5 full minutes. A few seconds may pass before the
    // accusation, but not half a minute.
    assert.deepStrictEqual(res.body.scoreBreakdown, {
      base: 100, hints: 0, wrongAccusations: 0, extraClues: 5, timeBonus: 5,
    });
    assert.strictEqual(res.body.score, 110);

    const { rows } = await db.query(
      "SELECT score, score_breakdown, extract(epoch FROM closed_at - started_at)::float8 AS secs FROM runs WHERE id = $1",
      [runId],
    );
    assert.strictEqual(rows[0].score, 110);
    assert.deepStrictEqual(rows[0].score_breakdown, res.body.scoreBreakdown);
    assert.ok(rows[0].secs >= 570 && rows[0].secs < 600, String(rows[0].secs));

    const run = await api.call("GET", `/runs/${runId}`);
    assert.strictEqual(run.body.status, "closed");
    assert.strictEqual(run.body.score, 110);
    assert.strictEqual(run.body.targetMinutes, 15);
    assert.deepStrictEqual(run.body.scoreBreakdown, res.body.scoreBreakdown);
    const secs = (Date.parse(run.body.closedAt) - Date.parse(run.body.startedAt)) / 1000;
    assert.ok(secs >= 570 && secs < 600, String(secs));
  });

  await t.test("timed run over target: no time bonus, and the case still closes", async (st) => {
    const api = await bonusCaseClient(st, "timed-over");
    const runId = await newTimedRun(api, 40 * 60);
    await accuse(api, runId, { suspectId: "s-ana" }); // wrong: -10
    await pinAll(api, runId, "s-ben");

    const res = await accuse(api, runId, { suspectId: "s-ben" });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.result, "correct");
    assert.deepStrictEqual(res.body.scoreBreakdown, {
      base: 100, hints: 0, wrongAccusations: -10, extraClues: 0, timeBonus: 0,
    });
    assert.strictEqual(res.body.score, 90);
    assert.strictEqual((await runRow(runId)).status, "closed");
  });

  await t.test("story runs get no time bonus however fast they are", async (st) => {
    const api = await bonusCaseClient(st, "story-fast");
    const runId = await newRun(api);
    await pinAll(api, runId, "s-ben");
    const res = await accuse(api, runId, { suspectId: "s-ben" });
    assert.strictEqual(res.body.scoreBreakdown.timeBonus, 0);
    assert.strictEqual(res.body.score, 100);
    const run = await api.call("GET", `/runs/${runId}`);
    assert.strictEqual(run.body.targetMinutes, null);
  });
});
