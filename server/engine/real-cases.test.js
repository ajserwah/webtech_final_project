// Checks the real case packages in cases/ (not the _test stub), and plays
// Case 2 through end to end when a test database is available.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const express = require("express");
const { loadCases, findPage } = require("./cases");
const { SKIP_DB, startApp, client, uniqueEmail } = require("../api/app-for-tests");

// tokens.js reads TOKEN_SECRET on first use.
if (!process.env.TOKEN_SECRET) process.env.TOKEN_SECRET = "real-cases-test-secret";

const CASES_DIR = path.join(__dirname, "..", "..", "cases");

// The server loads these at startup and refuses to start if one is broken.
const real = loadCases(CASES_DIR);

test("every real case package loads", () => {
  assert.ok(real.size >= 1);
  for (const id of real.keys()) assert.ok(!id.startsWith("_"));
});

test("case 2: addresses reach the right pages", () => {
  const c2 = real.get("case-2");
  const at = (pathname, search) => findPage(c2, pathname, search)?.id ?? null;
  assert.strictEqual(at("/", ""), "home");
  assert.strictEqual(at("/basket", "?id=2"), "basket-2");
  assert.strictEqual(at("/basket", "?id=1"), "basket-default");
  for (let n = 1; n <= 8; n++) assert.strictEqual(at("/event", `?basket=2&event=${n}`), `event-${n}`);
  assert.strictEqual(at("/event", "?event=7&basket=2"), "event-7"); // order doesn't matter
  assert.strictEqual(at("/event", "?basket=2&event=9"), "event-default");
  assert.strictEqual(at("/line", "?time=10%3A42"), "line-1042"); // what the GET form sends
  assert.strictEqual(at("/line", "?time=09:00"), "line"); // no record: the plain form page
  assert.strictEqual(at("/cards", "?name=esi"), "cards-esi");
  assert.strictEqual(at("/cards", "?name=yaw"), "cards-yaw");
  assert.strictEqual(at("/cards", "?name=kofi"), "cards-default");
  assert.strictEqual(at("/counting", ""), "counting");
});

test("case 2: the hidden pages and the answer never reach the public case file", () => {
  const pub = JSON.stringify(real.get("case-2").public);
  for (const hidden of ["event=7", "time=10:42", "name=yaw", "culprit", "-GH₵370"]) {
    assert.ok(!pub.includes(hidden), `case.json mentions ${hidden}`);
  }
  // The basket list links every event except 7.
  const list = real.get("case-2").pages.get("basket-2");
  for (const n of [1, 2, 3, 4, 5, 6, 8]) assert.match(list, new RegExp(`event=${n}"`));
  assert.doesNotMatch(list, /event=7/);
});

test("case 2: every suspect has a chat persona that gives away no clue", () => {
  const c2 = real.get("case-2");
  const personas = c2.secret.personas;
  assert.deepStrictEqual(Object.keys(personas).sort(), c2.public.suspects.map((s) => s.id).sort());
  // A slip only nudges toward a page: no persona holds a hidden address or
  // the exact time the money left, which the player has to find themselves.
  for (const [id, persona] of Object.entries(personas)) {
    const text = JSON.stringify(persona);
    for (const clue of ["event=7", "time=10:42", "name=yaw", "10:42", "11:05"]) {
      assert.ok(!text.includes(clue), `${id}'s persona mentions ${clue}`);
    }
  }
});

// --- Database-backed: one full play-through of Case 2 ---

test("case 2 plays through: find every clue by its address, then close the case", { skip: SKIP_DB }, async (t) => {
  const db = require("../db/pool");
  const email = uniqueEmail("case2");
  t.after(async () => {
    await db.query("DELETE FROM users WHERE email = $1", [email]);
    await db.getPool().end();
  });

  // Game API with only Case 2 loaded, and the case sites router beside it.
  const cases = new Map([["case-2", real.get("case-2")]]);
  const api = client(await startApp(t, { cases }));
  const sites = express();
  sites.locals.cases = cases;
  sites.use(require("../sites"));
  const sitesServer = await new Promise((resolve) => { const s = sites.listen(0, () => resolve(s)); });
  t.after(() => sitesServer.close());

  assert.strictEqual((await api.call("POST", "/auth/register", { displayName: "Ama", email, password: "password123" })).status, 201);
  const run = await api.call("POST", "/cases/case-2/runs", { mode: "story" });
  assert.strictEqual(run.status, 201);
  const siteKey = run.body.siteBase.split("/r/")[1];
  const site = async (address) => {
    const res = await fetch(`http://127.0.0.1:${sitesServer.address().port}/r/${siteKey}${address}`);
    assert.strictEqual(res.status, 200, address);
    return res.text();
  };
  const ref = (html, label) => new RegExp(`${label}: ([2-9A-HJKMNP-Z]{8})`).exec(html)[1];
  const save = (token) => api.call("POST", `/runs/${run.body.runId}/clues`, { token });

  // A linked event's ref is a decoy, not evidence.
  const event6 = await site("/event?basket=2&event=6");
  assert.strictEqual((await save(ref(event6, "Record ref"))).body.error.code, "notEvidence");

  // C1: change event=6 to event=7.
  const c1 = await save(ref(await site("/event?basket=2&event=7"), "Record ref"));
  assert.strictEqual(c1.body.clueId, "C1");

  // C2: the line chart form sends the time in the address (colon encoded).
  const line = await site("/line?time=10%3A42");
  assert.match(line, /Kofi Darko \(pew 14\)/);
  const lineRefs = [...line.matchAll(/class="ref">([2-9A-HJKMNP-Z]{8})</g)].map((m) => m[1]);
  assert.strictEqual(lineRefs.length, 2);
  assert.strictEqual((await save(lineRefs[1])).body.clueId, "C2");

  // C3: change name=esi to name=yaw.
  assert.strictEqual((await save(ref(await site("/cards?name=yaw"), "Log ref"))).body.clueId, "C3");

  // C4: the door comment in the counting room's source.
  const counting = await site("/counting");
  assert.match(counting, /<!-- Counting room door opened 11:05\./);
  assert.strictEqual((await save(ref(counting, "Door log ref"))).body.clueId, "C4");

  // The source tab can show an unlisted page by its address, not by its id.
  const byPath = await api.call("GET", `/runs/${run.body.runId}/source?path=${encodeURIComponent("/event?event=7&basket=2")}`);
  assert.strictEqual(byPath.body.pageId, "event-7");
  assert.strictEqual((await api.call("GET", `/runs/${run.body.runId}/source/event-7`)).status, 404);

  const accuse = (suspectId) => api.call("POST", `/runs/${run.body.runId}/accusation`, { suspectId });
  const link = (clueId) => api.call("PUT", `/runs/${run.body.runId}/links`, { clueId, suspectId: "kofi" });

  // Wrong suspects each get their own line from Ama.
  const yaw = await accuse("yaw");
  assert.strictEqual(yaw.body.result, "wrong");
  assert.match(yaw.body.line, /scan his card/);
  assert.match((await accuse("gifty")).body.line, /counting start/);

  // Kofi with only C1 pinned is not enough.
  await link("C1");
  assert.strictEqual((await accuse("kofi")).body.result, "noProof");

  // Kofi with C1 and C2 closes the case.
  await link("C2");
  const done = await accuse("kofi");
  assert.strictEqual(done.status, 200);
  assert.strictEqual(done.body.result, "correct");
  assert.match(done.body.line, /^Case closed\. Kofi/);
  assert.strictEqual(done.body.lessonCard.parts.length, 2);
  assert.strictEqual(done.body.score, 80); // placeholder scoring: two wrong accusations
});
