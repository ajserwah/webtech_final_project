// Checks the real case packages in cases/ (not the _test stub), and plays
// Case 2 through end to end when a test database is available.
const test = require("node:test");
const { after } = test;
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

test("case 1: the chain's clues are in the page but never in the public case file", () => {
  const c1 = real.get("case-1");
  const pub = JSON.stringify(c1.public);
  for (const hidden of ["gistqueen", "u7731", "culprit", "8:40", "Outside Adom Hall"]) {
    assert.ok(!pub.includes(hidden), `case.json mentions ${hidden}`);
  }
  const post = c1.pages.get("post-482");
  assert.match(post, /<!-- DEBUG: post_id=482 author_uid=u7731 created=Tue 21:04 trace=\{\{token:C1\}\} -->/);
  assert.match(post, /<p class="byline-full" hidden>[^<]*@gistqueen_adom[^<]*\{\{token:C2\}\}/);
  assert.match(post, /<li hidden>\s*<b>@kwesi_a<\/b>/);
  // The avatar is an inline picture, so its alt text never shows as broken-image text.
  assert.match(c1.pages.get("members"), /<img src="data:image\/svg\+xml,[^"]+"[^>]*alt="photo IMG_\{\{token:C3\}\}: Selina/);
  assert.match(c1.pages.get("library-board"), /<li style="display:none">[^\n]*Selina Owusu-Mensah, checked out[^\n]*\{\{token:C4\}\}/);
});

test("case 3: addresses reach the right pages, and the answer stays secret", () => {
  const c3 = real.get("case-3");
  const at = (pathname, search) => findPage(c3, pathname, search)?.id ?? null;
  for (const n of [1, 2, 3, 4]) assert.strictEqual(at("/session", `?id=${n}`), `session-${n}`);
  assert.strictEqual(at("/session", "?id=5"), "session-default");
  assert.strictEqual(at("/dashboard", "?creator=dela"), "dash-dela");
  assert.strictEqual(at("/dashboard", "?creator=kj"), "dash-kj");
  assert.strictEqual(at("/dashboard", "?creator=efua"), "dash-default");

  const pub = JSON.stringify(c3.public);
  for (const hidden of ["D-4471", "creator=kj", "11,400", "ch_session", "culprit", "Hall 4"]) {
    assert.ok(!pub.includes(hidden), `case.json mentions ${hidden}`);
  }
  // KJ's dashboard is never linked; the refused row is in the code but hidden.
  for (const html of c3.pages.values()) assert.doesNotMatch(html, /creator=kj/);
  assert.match(c3.pages.get("doorlog"), /<tr style="display:none">\s*<td>9:21 PM<\/td><td>Refused: studio pass suspended<\/td><td>Efua Manu<\/td>/);
});

// --- Database-backed: full play-throughs ---

// The pool is shared by every play-through, so it is closed once, at the end.
if (!SKIP_DB) after(() => require("../db/pool").getPool().end());

// A game API and a case site with only the given cases loaded, and a signed-in player.
async function playSetup(t, caseIds, label) {
  const db = require("../db/pool");
  const email = uniqueEmail(label);
  t.after(() => db.query("DELETE FROM users WHERE email = $1", [email]));
  const cases = new Map(caseIds.map((id) => [id, real.get(id)]));
  const api = client(await startApp(t, { cases }));
  const sites = express();
  sites.locals.cases = cases;
  sites.use(require("../sites"));
  const sitesServer = await new Promise((resolve) => { const s = sites.listen(0, () => resolve(s)); });
  t.after(() => sitesServer.close());
  assert.strictEqual((await api.call("POST", "/auth/register", { displayName: "Ama", email, password: "password123" })).status, 201);

  async function start(caseId) {
    const run = await api.call("POST", `/cases/${caseId}/runs`, { mode: "story" });
    assert.strictEqual(run.status, 201);
    const siteKey = run.body.siteBase.split("/r/")[1];
    const runId = run.body.runId;
    return {
      runId,
      site: async (address) => {
        const res = await fetch(`http://127.0.0.1:${sitesServer.address().port}/r/${siteKey}${address}`);
        assert.strictEqual(res.status, 200, address);
        return { html: await res.text(), setCookie: res.headers.getSetCookie() };
      },
      save: (token) => api.call("POST", `/runs/${runId}/clues`, { token }),
      link: (clueId, suspectId) => api.call("PUT", `/runs/${runId}/links`, { clueId, suspectId }),
      accuse: (suspectId) => api.call("POST", `/runs/${runId}/accusation`, { suspectId }),
    };
  }
  return { api, start };
}

const TOKEN = "([2-9A-HJKMNP-Z]{8})";
const grab = (html, pattern) => {
  const match = new RegExp(pattern).exec(html);
  assert.ok(match, `no match for ${pattern}`);
  return match[1];
};

test("case 1 plays through: follow the chain from the post to Selina", { skip: SKIP_DB }, async (t) => {
  const { start } = await playSetup(t, ["case-1"], "case1");
  const run = await start("case-1");

  const post = (await run.site("/post/482")).html;
  // A visible comment's id is a decoy, not evidence.
  assert.strictEqual((await run.save(grab(post, `@ama_k[\\s\\S]*?#${TOKEN}`))).body.error.code, "notEvidence");

  const expect = async (token, clueId) => assert.strictEqual((await run.save(token)).body.clueId, clueId);
  await expect(grab(post, `trace=${TOKEN} -->`), "C1");
  await expect(grab(post, `account u7731, ref ${TOKEN}`), "C2");
  await expect(grab((await run.site("/members")).html, `IMG_${TOKEN}: Selina`), "C3");
  await expect(grab((await run.site("/library/check-in")).html, `awaiting staff approval\\) <span class="e">entry ${TOKEN}`), "C4");
  await expect(grab((await run.site("/blog")).html, `draft ${TOKEN}: Tue 9:04 PM`), "C5");
  await expect(grab(post, `#${TOKEN} \\(waiting for a moderator\\)`), "C6");

  assert.match((await run.accuse("kwesi")).body.line, /different account/);
  assert.match((await run.accuse("abena")).body.line, /nervous is not guilty/);

  // The account and the time are not enough: the alt text ties it to Selina.
  await run.link("C1", "selina");
  await run.link("C2", "selina");
  assert.strictEqual((await run.accuse("selina")).body.result, "noProof");

  await run.link("C3", "selina");
  const done = await run.accuse("selina");
  assert.strictEqual(done.body.result, "correct");
  assert.match(done.body.line, /^Case closed\. Selina/);
  assert.strictEqual(done.body.lessonCard.parts.length, 2);
});

test("case 2 plays through: find every clue by its address, then close the case", { skip: SKIP_DB }, async (t) => {
  const { api, start } = await playSetup(t, ["case-2"], "case2");
  const run = await start("case-2");
  const site = async (address) => (await run.site(address)).html;
  const ref = (html, label) => grab(html, `${label}: ${TOKEN}`);

  // A linked event's ref is a decoy, not evidence.
  const event6 = await site("/event?basket=2&event=6");
  assert.strictEqual((await run.save(ref(event6, "Record ref"))).body.error.code, "notEvidence");

  // C1: change event=6 to event=7.
  assert.strictEqual((await run.save(ref(await site("/event?basket=2&event=7"), "Record ref"))).body.clueId, "C1");

  // C2: the line chart form sends the time in the address (colon encoded).
  const line = await site("/line?time=10%3A42");
  assert.match(line, /Kofi Darko \(pew 14\)/);
  const lineRefs = [...line.matchAll(/class="ref">([2-9A-HJKMNP-Z]{8})</g)].map((m) => m[1]);
  assert.strictEqual(lineRefs.length, 2);
  assert.strictEqual((await run.save(lineRefs[1])).body.clueId, "C2");

  // C3: change name=esi to name=yaw.
  assert.strictEqual((await run.save(ref(await site("/cards?name=yaw"), "Log ref"))).body.clueId, "C3");

  // C4: the door comment in the counting room's source.
  const counting = await site("/counting");
  assert.match(counting, /<!-- Counting room door opened 11:05\./);
  assert.strictEqual((await run.save(ref(counting, "Door log ref"))).body.clueId, "C4");

  // The source tab can show an unlisted page by its address, not by its id.
  const byPath = await api.call("GET", `/runs/${run.runId}/source?path=${encodeURIComponent("/event?event=7&basket=2")}`);
  assert.strictEqual(byPath.body.pageId, "event-7");
  assert.strictEqual((await api.call("GET", `/runs/${run.runId}/source/event-7`)).status, 404);

  // Wrong suspects each get their own line from Ama.
  const yaw = await run.accuse("yaw");
  assert.strictEqual(yaw.body.result, "wrong");
  assert.match(yaw.body.line, /scan his card/);
  assert.match((await run.accuse("gifty")).body.line, /counting start/);

  // Kofi with only C1 pinned is not enough.
  await run.link("C1", "kofi");
  assert.strictEqual((await run.accuse("kofi")).body.result, "noProof");

  // Kofi with C1 and C2 closes the case.
  await run.link("C2", "kofi");
  const done = await run.accuse("kofi");
  assert.strictEqual(done.status, 200);
  assert.strictEqual(done.body.result, "correct");
  assert.match(done.body.line, /^Case closed\. Kofi/);
  assert.strictEqual(done.body.lessonCard.parts.length, 2);
  // Two wrong accusations (-20), C3 and C4 found but not required (+10).
  assert.deepStrictEqual(done.body.scoreBreakdown, { base: 100, hints: 0, wrongAccusations: -20, extraClues: 10, timeBonus: 0 });
  assert.strictEqual(done.body.score, 90);
});

test("case 3 plays through: read the cookies, spot the forgery, close the case", { skip: SKIP_DB }, async (t) => {
  const { api, start } = await playSetup(t, ["case-3"], "case3");
  const run = await start("case-3");
  const jar = async (address) => {
    const res = await api.call("GET", `/runs/${run.runId}/cookies?path=${encodeURIComponent(address)}`);
    assert.strictEqual(res.status, 200, address);
    return Object.fromEntries(res.body.cookies.map((c) => [c.name, c]));
  };
  const expect = async (token, clueId) => assert.strictEqual((await run.save(token)).body.clueId, clueId);

  // KJ's own 7:50 session: its entry ref is a decoy.
  assert.strictEqual((await run.save((await jar("/session?id=1")).ch_entry.value)).body.error.code, "notEvidence");

  // C1: Papa's cookie expires 10:40 PM, so he logged in at 9:40.
  const papa = await jar("/session?id=4");
  assert.deepStrictEqual(papa.ch_session, { name: "ch_session", value: "papa.D-6120.f3b9e0", expires: "2026-11-27T22:40:00Z", path: "/" });
  await expect(papa.ch_entry.value, "C1");

  // C2: the hidden refused row in the door log.
  const doorlog = (await run.site("/studio/doorlog")).html;
  await expect(grab(doorlog, `Efua Manu</td><td>none</td><td class="ref">${TOKEN}`), "C2");

  // C3: the guest feed comment in the stream control page's source.
  await expect(grab((await run.site("/studio/stream")).html, `guest feed: dela\\.quaye[^>]*feed ${TOKEN} -->`), "C3");

  // C4: the forged cookie, read the way a browser gets it from the case site.
  const forged = await run.site("/session?id=3");
  assert.ok(forged.setCookie.some((c) => c.startsWith("ch_session=ghostryder.D-4471.test;") && /Expires=Thu, 31 Dec 2099/.test(c)));
  await expect(grab(forged.setCookie.join("\n"), `ch_entry=${TOKEN};`), "C4");

  // C5: Nana Yaw's real cookie uses the same device.
  const nyaw = await jar("/session?id=2");
  assert.match(nyaw.ch_session.value, /^nyaw\.D-4471\./);
  await expect(nyaw.ch_entry.value, "C5");

  // C6: change creator=dela to creator=kj.
  await expect(grab((await run.site("/dashboard?creator=kj")).html, `dashboard ref ${TOKEN}`), "C6");

  // GhostRyder is the expected wrong answer.
  assert.match((await run.accuse("ghostryder")).body.line, /expire in 2099/);

  // The forgery alone points at someone; the matching device names him.
  await run.link("C4", "nyaw");
  assert.strictEqual((await run.accuse("nyaw")).body.result, "noProof");
  await run.link("C5", "nyaw");
  const done = await run.accuse("nyaw");
  assert.strictEqual(done.body.result, "correct");
  assert.match(done.body.line, /^Case closed\. Nana Yaw/);
  // One wrong accusation (-10), C1, C2, C3 and C6 found but not required (+20).
  assert.deepStrictEqual(done.body.scoreBreakdown, { base: 100, hints: 0, wrongAccusations: -10, extraClues: 20, timeBonus: 0 });
  assert.strictEqual(done.body.score, 110);
});
