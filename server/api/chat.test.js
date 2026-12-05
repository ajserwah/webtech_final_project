// Tests for suspect chat with stand-in providers (no real AI is ever called):
// the question cap across suspects and runs, two questions at once, failures
// and timeouts that give the question back, and what the AI is sent.
const test = require("node:test");
const assert = require("node:assert");
const { SKIP_DB, startApp, loadTestCases, client, fixture, shape, uniqueEmail } = require("./app-for-tests");
const { MESSAGE_CAP, MAX_QUESTION_LENGTH, QUESTIONS_PER_MINUTE } = require("./chat");

// A provider the tests control: it records what it was sent and answers,
// fails or hangs on request. No real AI is ever called in npm test.
function testProvider() {
  return {
    name: "test",
    calls: [],
    mode: "answer",
    async reply(request) {
      this.calls.push(request);
      if (this.mode === "fail") throw new Error("provider down");
      if (this.mode === "hang") return new Promise(() => {});
      if (this.mode === "empty") return "   ";
      if (this.mode === "markup") return '<invoke name="x"></invoke> Sorry, here is my reply: I was home.';
      return `Answer ${this.calls.length}.`;
    },
  };
}

// The stub case, with Ana's persona removed so she can't be chatted with.
function casesWithoutAnasPersona() {
  const cases = loadTestCases();
  const stub = cases.get("_test");
  const { "s-ana": _removed, ...personas } = stub.secret.personas;
  cases.set("_test", { ...stub, secret: { ...stub.secret, personas } });
  return cases;
}

// --- No database needed ---

test("chat needs a signed-in player", async (t) => {
  const api = client(await startApp(t));
  const ask = await api.call("POST", "/runs/r_whatever/chat", { suspectId: "s-ben", message: "Hi" });
  assert.strictEqual(ask.status, 401);
  assert.strictEqual(ask.body.error.code, "signedOut");
  const history = await api.call("GET", "/runs/r_whatever/chat/s-ben");
  assert.strictEqual(history.status, 401);
});

// --- Database-backed ---

test("suspect chat", { skip: SKIP_DB }, async (t) => {
  const db = require("../db/pool");
  const created = [];
  t.after(async () => {
    if (created.length) await db.query("DELETE FROM users WHERE email = ANY($1)", [created]);
    await db.getPool().end();
  });

  const provider = testProvider();
  const base = await startApp(t, { locals: { chatProvider: provider, chatTimeoutMs: 200 } });

  async function signedInClient(label, appBase = base) {
    const api = client(appBase);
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
  const ask = (api, runId, message, suspectId = "s-ben") =>
    api.call("POST", `/runs/${runId}/chat`, { suspectId, message });
  const history = (api, runId, suspectId = "s-ben") => api.call("GET", `/runs/${runId}/chat/${suspectId}`);
  // Questions already asked, written straight to the table (no AI, no rate limit).
  async function pretendAsked(runId, count, suspectId = "s-ben") {
    for (let i = 0; i < count; i++) {
      await db.query("INSERT INTO chat_messages (run_id, suspect_id, role, text) VALUES ($1, $2, 'player', $3)", [runId, suspectId, `Old question ${i}`]);
    }
  }

  await t.test("asking gets a reply, and both are stored", async () => {
    provider.mode = "answer";
    const api = await signedInClient("asker");
    const runId = await newRun(api);

    const res = await ask(api, runId, "  Where were you at midnight?  ");
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("chat.send.ok")));
    assert.strictEqual(res.body.messagesLeft, MESSAGE_CAP - 1);
    assert.match(res.body.reply, /^Answer \d+\.$/);

    const { rows } = await db.query("SELECT role, text FROM chat_messages WHERE run_id = $1 ORDER BY id", [runId]);
    assert.deepStrictEqual(rows, [
      { role: "player", text: "Where were you at midnight?" },
      { role: "suspect", text: res.body.reply },
    ]);
  });

  await t.test("the AI gets only this suspect's persona and this conversation", async () => {
    provider.mode = "answer";
    const api = await signedInClient("prompt");
    const runId = await newRun(api);
    await ask(api, runId, "Ana, did anyone else have access?", "s-ana");
    await ask(api, runId, "Ben, where were you?");
    await ask(api, runId, "Ben, are you sure?");

    const { system, messages } = provider.calls.at(-1);
    const stub = loadTestCases().get("_test");
    assert.ok(system.includes(stub.secret.personas["s-ben"].hiding));
    assert.ok(!system.includes(stub.secret.personas["s-ana"].hiding), "Ben's prompt holds Ana's persona");
    assert.deepStrictEqual(messages.map((m) => [m.role, m.content]), [
      ["user", "Ben, where were you?"],
      ["assistant", messages[1].content],
      ["user", "Ben, are you sure?"],
    ]);
  });

  await t.test("history: this run's conversation, oldest first, with the count", async () => {
    provider.mode = "answer";
    const api = await signedInClient("history");
    const runId = await newRun(api);

    const empty = await history(api, runId);
    assert.strictEqual(empty.status, 200);
    assert.deepStrictEqual(empty.body, { messages: [], messagesLeft: MESSAGE_CAP });

    const asked = await ask(api, runId, "First question");
    const res = await history(api, runId);
    assert.deepStrictEqual(shape(res.body), shape(fixture("chat.history.ok")));
    assert.deepStrictEqual(res.body, {
      messages: [{ role: "player", text: "First question" }, { role: "suspect", text: asked.body.reply }],
      messagesLeft: MESSAGE_CAP - 1,
    });

    // Another suspect's conversation is separate, but the count is the case's.
    assert.deepStrictEqual((await history(api, runId, "s-ana")).body, { messages: [], messagesLeft: MESSAGE_CAP - 1 });
  });

  await t.test("the cap counts every suspect and every run of the case", async () => {
    provider.mode = "answer";
    const api = await signedInClient("capped");
    const firstRun = await newRun(api);
    await pretendAsked(firstRun, MESSAGE_CAP - 3);
    await pretendAsked(firstRun, 2, "s-ana");

    const secondRun = await newRun(api);
    assert.deepStrictEqual((await history(api, secondRun)).body, { messages: [], messagesLeft: 1 });

    const last = await ask(api, secondRun, "My last question");
    assert.strictEqual(last.status, 200);
    assert.strictEqual(last.body.messagesLeft, 0);

    const over = await ask(api, secondRun, "One more?");
    assert.strictEqual(over.status, 409);
    assert.strictEqual(over.body.error.code, "noMessagesLeft");
    assert.deepStrictEqual(over.body, fixture("chat.send.noMessagesLeft"));

    // The limit is for the whole case, so Ana is out of questions too.
    const ana = await ask(api, secondRun, "Hello Ana", "s-ana");
    assert.strictEqual(ana.status, 409);
    assert.strictEqual(ana.body.error.code, "noMessagesLeft");
    assert.strictEqual((await history(api, secondRun, "s-ana")).body.messagesLeft, 0);
  });

  await t.test("two questions at once can't both take the last place", async () => {
    provider.mode = "answer";
    const api = await signedInClient("race");
    const runId = await newRun(api);
    await pretendAsked(runId, MESSAGE_CAP - 1);

    // Even when the two questions go to different suspects.
    const results = await Promise.all([ask(api, runId, "Quick one"), ask(api, runId, "Quick two", "s-ana")]);
    assert.deepStrictEqual(results.map((r) => r.status).sort(), [200, 409]);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM chat_messages WHERE run_id = $1 AND role = 'player'", [runId]);
    assert.strictEqual(rows[0].n, MESSAGE_CAP);
  });

  await t.test("when the AI fails, times out, says nothing or leaks markup: 503, and nothing is counted", async () => {
    const api = await signedInClient("unavailable");
    const runId = await newRun(api);

    for (const mode of ["fail", "hang", "empty", "markup"]) {
      provider.mode = mode;
      const res = await ask(api, runId, `Try while ${mode}`);
      assert.strictEqual(res.status, 503, mode);
      assert.deepStrictEqual(res.body, fixture("chat.send.chatUnavailable"));
    }
    assert.deepStrictEqual((await history(api, runId)).body, { messages: [], messagesLeft: MESSAGE_CAP });

    provider.mode = "answer";
    assert.strictEqual((await ask(api, runId, "Working again?")).status, 200);
  });

  await t.test("with chat switched off, every question is chatUnavailable", async (st) => {
    const offBase = await startApp(st, { locals: { chatProvider: null } });
    const api = await signedInClient("off", offBase);
    const runId = await api.call("POST", "/cases/_test/runs", { mode: "story" }).then((r) => r.body.runId);
    const res = await api.call("POST", `/runs/${runId}/chat`, { suspectId: "s-ben", message: "Hello?" });
    assert.strictEqual(res.status, 503);
    assert.strictEqual(res.body.error.code, "chatUnavailable");
  });

  await t.test("unknown suspects and suspects without a persona", async (st) => {
    const noPersonaBase = await startApp(st, { cases: casesWithoutAnasPersona(), locals: { chatProvider: provider } });
    const api = await signedInClient("persona", noPersonaBase);
    const runId = await api.call("POST", "/cases/_test/runs", { mode: "story" }).then((r) => r.body.runId);

    const unknown = await api.call("POST", `/runs/${runId}/chat`, { suspectId: "s-nobody", message: "Hi" });
    assert.strictEqual(unknown.status, 422);
    assert.deepStrictEqual(unknown.body, fixture("chat.send.noSuspect"));
    const unknownHistory = await api.call("GET", `/runs/${runId}/chat/s-nobody`);
    assert.strictEqual(unknownHistory.status, 404);
    assert.deepStrictEqual(unknownHistory.body, fixture("chat.history.noSuspect"));

    const silent = await api.call("POST", `/runs/${runId}/chat`, { suspectId: "s-ana", message: "Hi" });
    assert.strictEqual(silent.status, 422);
    assert.deepStrictEqual(silent.body, fixture("chat.send.noPersona"));
    const silentHistory = await api.call("GET", `/runs/${runId}/chat/s-ana`);
    assert.strictEqual(silentHistory.status, 422);
    assert.deepStrictEqual(silentHistory.body, fixture("chat.history.noPersona"));
  });

  await t.test("the body is checked: both fields, non-empty, nothing extra, not too long", async () => {
    const api = await signedInClient("body");
    const runId = await newRun(api);
    const bad = [
      { suspectId: "s-ben" },
      { suspectId: "s-ben", message: "   " },
      { suspectId: "s-ben", message: 42 },
      { suspectId: "s-ben", message: "Hi", extra: true },
      { suspectId: "s-ben", message: "x".repeat(MAX_QUESTION_LENGTH + 1) },
    ];
    for (const body of bad) {
      const res = await api.call("POST", `/runs/${runId}/chat`, body);
      assert.strictEqual(res.status, 400, JSON.stringify(body).slice(0, 60));
      assert.strictEqual(res.body.error.code, "badBody");
    }
    // Bad requests count toward the rate limit (like clue saves), so use a fresh run.
    provider.mode = "answer";
    const longest = await ask(api, await newRun(api), "x".repeat(MAX_QUESTION_LENGTH));
    assert.strictEqual(longest.status, 200);
  });

  await t.test(`more than ${QUESTIONS_PER_MINUTE} questions a minute is rate limited`, async () => {
    provider.mode = "answer";
    const api = await signedInClient("fast");
    const runId = await newRun(api);
    for (let i = 0; i < QUESTIONS_PER_MINUTE; i++) {
      assert.strictEqual((await ask(api, runId, `Question ${i}`)).status, 200);
    }
    const res = await api.call("POST", `/runs/${runId}/chat`, { suspectId: "s-ben", message: "Too fast" });
    assert.strictEqual(res.status, 429);
    assert.deepStrictEqual(res.body, fixture("chat.send.rateLimited"));
  });

  await t.test("a closed run can't chat, but its history can still be read", async () => {
    provider.mode = "answer";
    const api = await signedInClient("closed");
    const runId = await newRun(api);
    await ask(api, runId, "Before the end");
    await db.query("UPDATE runs SET status = 'closed' WHERE id = $1", [runId]);

    const res = await ask(api, runId, "After the end");
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, "runClosed");
    assert.strictEqual((await history(api, runId)).body.messages.length, 2);
  });

  await t.test("someone else's run is not found", async () => {
    const owner = await signedInClient("owner");
    const other = await signedInClient("other");
    const runId = await newRun(owner);
    assert.strictEqual((await ask(other, runId, "Hi")).status, 404);
    assert.strictEqual((await history(other, runId)).status, 404);
  });
});
