// Tests for pinning and unpinning clues on suspects (the crime board).
const test = require("node:test");
const assert = require("node:assert");
const { SKIP_DB, startApp, client, fixture, shape, uniqueEmail } = require("./app-for-tests");

// --- No database needed ---

test("linking and unlinking need a signed-in player", async (t) => {
  const api = client(await startApp(t));
  for (const method of ["PUT", "DELETE"]) {
    const res = await api.call(method, "/runs/r_whatever/links", { clueId: "C1", suspectId: "s-ana" });
    assert.strictEqual(res.status, 401, method);
    assert.strictEqual(res.body.error.code, "signedOut");
  }
});

// --- Database-backed ---

test("evidence board links", { skip: SKIP_DB }, async (t) => {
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
  async function newRun(api, foundClues = ["C1", "C2"]) {
    const res = await api.call("POST", "/cases/_test/runs", { mode: "story" });
    assert.strictEqual(res.status, 201);
    const runId = res.body.runId;
    for (const clueId of foundClues) {
      await db.query("INSERT INTO found_clues (run_id, clue_id) VALUES ($1, $2)", [runId, clueId]);
    }
    return runId;
  }
  const pin = (api, runId, body) => api.call("PUT", `/runs/${runId}/links`, body);
  const unpin = (api, runId, body) => api.call("DELETE", `/runs/${runId}/links`, body);
  async function rowCount(runId) {
    const { rows } = await db.query("SELECT count(*)::int AS n FROM links WHERE run_id = $1", [runId]);
    return rows[0].n;
  }

  const owner = await signedInClient("owner");
  const other = await signedInClient("other");

  await t.test("pinning a found clue is 200 with the full list and the fixture keys", async () => {
    const runId = await newRun(owner);
    const first = await pin(owner, runId, { clueId: "C2", suspectId: "s-ben" });
    assert.strictEqual(first.status, 200);
    assert.deepStrictEqual(shape(first.body), shape(fixture("links.put.ok")));
    assert.deepStrictEqual(first.body, { links: [{ clueId: "C2", suspectId: "s-ben" }] });

    const second = await pin(owner, runId, { clueId: "C1", suspectId: "s-ana" });
    assert.strictEqual(second.status, 200);
    assert.deepStrictEqual(second.body, {
      links: [
        { clueId: "C1", suspectId: "s-ana" },
        { clueId: "C2", suspectId: "s-ben" },
      ],
    });
  });

  await t.test("pinning twice is safe and stores one row", async () => {
    const runId = await newRun(owner);
    const first = await pin(owner, runId, { clueId: "C1", suspectId: "s-ana" });
    const second = await pin(owner, runId, { clueId: "C1", suspectId: "s-ana" });
    assert.strictEqual(second.status, 200);
    assert.deepStrictEqual(second.body, first.body);
    assert.strictEqual(await rowCount(runId), 1);
  });

  await t.test("one clue can be pinned on several suspects", async () => {
    const runId = await newRun(owner);
    await pin(owner, runId, { clueId: "C1", suspectId: "s-ben" });
    const res = await pin(owner, runId, { clueId: "C1", suspectId: "s-ana" });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body.links, [
      { clueId: "C1", suspectId: "s-ana" },
      { clueId: "C1", suspectId: "s-ben" },
    ]);
  });

  await t.test("an unknown suspect is 422 noSuspect", async () => {
    const runId = await newRun(owner);
    const res = await pin(owner, runId, { clueId: "C1", suspectId: "s-nobody" });
    assert.strictEqual(res.status, 422);
    assert.deepStrictEqual(res.body, fixture("links.put.noSuspect"));
    assert.strictEqual(await rowCount(runId), 0);
  });

  await t.test("a clue this run hasn't found is 422 clueNotFound", async () => {
    const runId = await newRun(owner, ["C1"]);
    for (const clueId of ["C2", "C99"]) {
      const res = await pin(owner, runId, { clueId, suspectId: "s-ana" });
      assert.strictEqual(res.status, 422, clueId);
      assert.deepStrictEqual(res.body, fixture("links.put.clueNotFound"));
    }
    // Found in another run doesn't count.
    await newRun(owner, ["C2"]);
    const res = await pin(owner, runId, { clueId: "C2", suspectId: "s-ana" });
    assert.strictEqual(res.status, 422);
    assert.strictEqual(await rowCount(runId), 0);
  });

  await t.test("deleting a link, or one that isn't there, is 200 with the full list", async () => {
    const runId = await newRun(owner);
    await pin(owner, runId, { clueId: "C1", suspectId: "s-ana" });
    await pin(owner, runId, { clueId: "C2", suspectId: "s-ana" });

    const removed = await unpin(owner, runId, { clueId: "C1", suspectId: "s-ana" });
    assert.strictEqual(removed.status, 200);
    assert.deepStrictEqual(shape(removed.body), shape(fixture("links.delete.ok")));
    assert.deepStrictEqual(removed.body, { links: [{ clueId: "C2", suspectId: "s-ana" }] });

    for (const body of [
      { clueId: "C1", suspectId: "s-ana" },
      { clueId: "C9", suspectId: "s-nobody" },
    ]) {
      const res = await unpin(owner, runId, body);
      assert.strictEqual(res.status, 200, JSON.stringify(body));
      assert.deepStrictEqual(res.body, removed.body);
    }

    const last = await unpin(owner, runId, { clueId: "C2", suspectId: "s-ana" });
    assert.strictEqual(last.status, 200);
    assert.deepStrictEqual(last.body, { links: [] });
  });

  await t.test("the list matches GET /runs/:runId links", async () => {
    const runId = await newRun(owner);
    await pin(owner, runId, { clueId: "C2", suspectId: "s-ana" });
    await pin(owner, runId, { clueId: "C1", suspectId: "s-ben" });
    const res = await pin(owner, runId, { clueId: "C1", suspectId: "s-ana" });
    const run = await owner.call("GET", `/runs/${runId}`);
    assert.strictEqual(run.status, 200);
    assert.deepStrictEqual(run.body.links, res.body.links);
  });

  await t.test("someone else's run and an unknown run are 404 noRun", async () => {
    const runId = await newRun(owner);
    const body = { clueId: "C1", suspectId: "s-ana" };
    for (const res of [
      await pin(other, runId, body),
      await unpin(other, runId, body),
      await pin(owner, "r_0000000000000000", body),
      await unpin(owner, "r_0000000000000000", body),
    ]) {
      assert.strictEqual(res.status, 404);
      assert.deepStrictEqual(res.body, fixture("runs.get.noRun"));
    }
    assert.strictEqual(await rowCount(runId), 0);
  });

  await t.test("a closed run is 409 runClosed", async () => {
    const runId = await newRun(owner);
    await pin(owner, runId, { clueId: "C1", suspectId: "s-ana" });
    await db.query("UPDATE runs SET status = 'closed', closed_at = now() WHERE id = $1", [runId]);
    for (const res of [
      await pin(owner, runId, { clueId: "C2", suspectId: "s-ana" }),
      await unpin(owner, runId, { clueId: "C1", suspectId: "s-ana" }),
    ]) {
      assert.strictEqual(res.status, 409);
      assert.deepStrictEqual(res.body.error, {
        code: "runClosed",
        message: "This case is closed. Start a new run to keep playing.",
      });
    }
    assert.strictEqual(await rowCount(runId), 1);
  });

  await t.test("a bad body is 400 badBody", async () => {
    const runId = await newRun(owner);
    for (const body of [
      undefined,
      {},
      { clueId: "C1" },
      { suspectId: "s-ana" },
      { clueId: "", suspectId: "s-ana" },
      { clueId: 1, suspectId: "s-ana" },
      { clueId: "C1", suspectId: "s-ana", extra: true },
    ]) {
      for (const send of [pin, unpin]) {
        const res = await send(owner, runId, body);
        assert.strictEqual(res.status, 400, JSON.stringify(body));
        assert.strictEqual(res.body.error.code, "badBody");
      }
    }
  });
});
