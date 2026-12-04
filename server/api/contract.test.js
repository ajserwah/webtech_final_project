// Contract tests: every real API response has exactly the keys (and value
// types) of its fixture in fixtures/, plus the status the README gives it.
// The fixtures are what the frontend's ?fake mode uses, so a difference here
// means the frontend and the server disagree.
//
// Each fixture gets one entry in CONTRACTS below. An entry drives a real flow
// against the app (register, start a run, save clues with real tokens, pin
// links...) and returns the response it ended on. When an endpoint lands,
// add its fixtures here: the coverage test at the bottom fails until you do.
//
// Fixtures use Case 1 data; these tests use the _test stub case. Only the
// shapes have to match, not the values.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { SKIP_DB, startApp, loadTestCases, client, fixture, uniqueEmail } = require("./app-for-tests");
const { shapeDiff } = require("./shape-diff");

// tokens.js reads TOKEN_SECRET on first use.
if (!process.env.TOKEN_SECRET) process.env.TOKEN_SECRET = "test-token-secret";
const tokens = require("../engine/tokens");
const { MESSAGE_CAP, QUESTIONS_PER_MINUTE } = require("./chat");

// Suspect chat's AI for these tests: answers, or fails when told to.
const contractChat = {
  name: "contract",
  fail: false,
  async reply() {
    if (this.fail) throw new Error("provider down");
    return "I was asleep, like I said.";
  },
};

const FIXTURES_DIR = path.join(__dirname, "..", "..", "fixtures");
const PASSWORD = "password123";
// A copy of the stub case numbered after it, so it is locked for a new player
// (see contractCases below).
const LOCKED_CASE = "_test2";

// Fixtures no entry can produce, with the reason. Keep this empty if you can:
// a fixture in here is a contract nobody checks.
const SKIPPED = {};

// One entry per fixture:
//   fixture  the fixture's name (file name without .json)
//   status   the HTTP status from fixtures/README.md
//   allow    shapeDiff options, for differences the fixture can't show (see shape-diff.js)
//   produce  async (h) => response from h's helpers ({ status, body })
const CONTRACTS = [
  // --- Accounts ---
  {
    fixture: "auth.register.ok",
    status: 201,
    produce: (h) => h.register("register"),
  },
  {
    fixture: "auth.register.emailTaken",
    status: 409,
    produce: (h) => h.anon().call("POST", "/auth/register", {
      displayName: "Again", email: h.playerEmail, password: PASSWORD,
    }),
  },
  {
    fixture: "auth.login.ok",
    status: 200,
    produce: (h) => h.anon().call("POST", "/auth/login", { email: h.playerEmail, password: PASSWORD }),
  },
  {
    fixture: "auth.login.badLogin",
    status: 401,
    produce: (h) => h.anon().call("POST", "/auth/login", { email: h.playerEmail, password: "not-the-password" }),
  },
  {
    fixture: "auth.logout.ok",
    status: 200,
    produce: async (h) => {
      const api = h.anon();
      await h.register("logout", api);
      return api.call("POST", "/auth/logout");
    },
  },
  {
    fixture: "me.get.ok",
    status: 200,
    // Give the player a badge first so the badges array has an item to compare.
    produce: async (h) => {
      const me = await h.player.call("GET", "/me");
      await require("../db/pool").query(
        "INSERT INTO badges (user_id, badge_id) VALUES ($1, 'first-case') ON CONFLICT DO NOTHING",
        [me.body.player.id],
      );
      return h.player.call("GET", "/me");
    },
  },
  {
    fixture: "me.get.signedOut",
    status: 401,
    produce: (h) => h.anon().call("GET", "/me"),
  },

  // --- Cases ---
  {
    fixture: "cases.list.ok",
    status: 200,
    // A locked case's title is hidden (null) until it unlocks. The app here
    // has the stub case plus a locked copy, like case-1 and case-2 in the fixture.
    allow: { nullable: { "cases[].title": "string" } },
    produce: (h) => h.player.call("GET", "/cases"),
  },
  {
    fixture: "cases.get.ok",
    status: 200,
    // The stub case has no content notes and Case 1 has no witnesses.
    allow: { emptyArrays: ["contentNotes", "witnesses"] },
    produce: (h) => h.player.call("GET", "/cases/_test"),
  },
  {
    fixture: "cases.get.locked",
    status: 403,
    produce: (h) => h.player.call("GET", `/cases/${LOCKED_CASE}`),
  },

  // --- Runs ---
  {
    fixture: "runs.create.ok",
    status: 201,
    produce: (h) => h.player.call("POST", "/cases/_test/runs", { mode: "story" }),
  },
  {
    fixture: "runs.create.noCase",
    status: 404,
    produce: (h) => h.player.call("POST", "/cases/no-such-case/runs", { mode: "story" }),
  },
  {
    fixture: "runs.get.ok",
    status: 200,
    // score, closedAt and scoreBreakdown are null until the run is closed.
    // targetMinutes is null unless the run is timed.
    allow: {
      nullable: { score: "number", closedAt: "string", scoreBreakdown: "object", targetMinutes: "number" },
    },
    produce: async (h) => {
      // A timed run with a clue, a link and a hint, so every array has an
      // item to compare and targetMinutes is a number.
      const runId = await h.newRun(h.player, "timed");
      await h.saveClue(runId, "C1");
      await h.link(runId, "C1", "s-ben");
      await h.player.call("POST", `/runs/${runId}/hints`);
      return h.player.call("GET", `/runs/${runId}`);
    },
  },
  {
    fixture: "runs.get.noRun",
    status: 404,
    produce: (h) => h.player.call("GET", "/runs/r_0000000000000000"),
  },

  // --- Clues ---
  {
    fixture: "clues.save.ok",
    status: 200,
    produce: async (h) => h.saveClue(await h.newRun(), "C1"),
  },
  {
    fixture: "clues.save.notEvidence",
    status: 422,
    produce: async (h) => h.player.call("POST", `/runs/${await h.newRun()}/clues`, { token: "WRONG234" }),
  },
  {
    fixture: "clues.save.rateLimited",
    status: 429,
    produce: async (h) => {
      // Ten tries a minute per run; the eleventh is refused.
      const runId = await h.newRun();
      for (let i = 0; i < 10; i++) {
        await h.player.call("POST", `/runs/${runId}/clues`, { token: "WRONG" + i });
      }
      return h.player.call("POST", `/runs/${runId}/clues`, { token: "WRONG234" });
    },
  },

  // --- Hints ---
  {
    fixture: "hints.next.ok",
    status: 200,
    produce: async (h) => h.player.call("POST", `/runs/${await h.newRun()}/hints`),
  },
  {
    fixture: "hints.next.noMoreHints",
    status: 409,
    produce: async (h) => {
      // With every clue found there is nothing left to hint at.
      const runId = await h.newRun();
      await h.saveClue(runId, "C1");
      await h.saveClue(runId, "C2");
      return h.player.call("POST", `/runs/${runId}/hints`);
    },
  },

  // --- Evidence board links ---
  {
    fixture: "links.put.ok",
    status: 200,
    produce: async (h) => {
      const runId = await h.newRun();
      await h.saveClue(runId, "C1");
      await h.saveClue(runId, "C2");
      await h.link(runId, "C1", "s-ben");
      return h.link(runId, "C2", "s-ben");
    },
  },
  {
    fixture: "links.put.clueNotFound",
    status: 422,
    produce: async (h) => h.link(await h.newRun(), "C1", "s-ben"),
  },
  {
    fixture: "links.put.noSuspect",
    status: 422,
    produce: async (h) => {
      const runId = await h.newRun();
      await h.saveClue(runId, "C1");
      return h.link(runId, "C1", "s-nobody");
    },
  },
  {
    fixture: "links.delete.ok",
    status: 200,
    produce: async (h) => {
      // Two links, remove one, so the list that comes back isn't empty.
      const runId = await h.newRun();
      await h.saveClue(runId, "C1");
      await h.saveClue(runId, "C2");
      await h.link(runId, "C1", "s-ben");
      await h.link(runId, "C2", "s-ben");
      return h.player.call("DELETE", `/runs/${runId}/links`, { clueId: "C2", suspectId: "s-ben" });
    },
  },

  // --- Source tab ---
  {
    fixture: "source.get.ok",
    status: 200,
    produce: async (h) => h.player.call("GET", `/runs/${await h.newRun()}/source/home`),
  },
  {
    fixture: "source.get.noPage",
    status: 404,
    produce: async (h) => h.player.call("GET", `/runs/${await h.newRun()}/source/no-such-page`),
  },
  {
    fixture: "source.byPath.ok",
    status: 200,
    // The stub's unlisted page, found by its address (query string included).
    produce: async (h) => h.player.call(
      "GET",
      `/runs/${await h.newRun()}/source?path=${encodeURIComponent("/event?event=7&basket=2")}`,
    ),
  },
  {
    fixture: "source.byPath.noPage",
    status: 404,
    produce: async (h) => h.player.call("GET", `/runs/${await h.newRun()}/source?path=%2Fno-such-page`),
  },

  // --- Cookie jar ---
  {
    fixture: "cookies.byPath.ok",
    status: 200,
    // The stub's unlisted session page, which sets two cookies. A cookie
    // with no expiry has expires: null.
    allow: { nullable: { "cookies[].expires": "string" } },
    produce: async (h) => h.player.call(
      "GET",
      `/runs/${await h.newRun()}/cookies?path=${encodeURIComponent("/session?id=1")}`,
    ),
  },
  {
    fixture: "cookies.byPath.noPage",
    status: 404,
    produce: async (h) => h.player.call("GET", `/runs/${await h.newRun()}/cookies?path=%2Fno-such-page`),
  },

  // --- Accusation ---
  {
    fixture: "accusation.make.ok",
    status: 200,
    produce: async (h) => {
      const runId = await h.newRun();
      for (const clueId of ["C1", "C2"]) {
        await h.saveClue(runId, clueId);
        await h.link(runId, clueId, "s-ben");
      }
      return h.accuse(runId, "s-ben");
    },
  },
  {
    fixture: "accusation.make.noProof",
    status: 200,
    // The culprit, with nothing pinned on them yet.
    produce: async (h) => h.accuse(await h.newRun(), "s-ben"),
  },
  {
    fixture: "accusation.make.wrong",
    status: 200,
    produce: async (h) => h.accuse(await h.newRun(), "s-ana"),
  },
  {
    fixture: "accusation.make.noSuspect",
    status: 422,
    produce: async (h) => h.accuse(await h.newRun(), "s-nobody"),
  },

  // --- Suspect chat ---
  {
    fixture: "chat.send.ok",
    status: 200,
    produce: async (h) => h.ask(await h.newRun(), "s-ben", "Where were you at midnight?"),
  },
  {
    fixture: "chat.send.noSuspect",
    status: 422,
    produce: async (h) => h.ask(await h.newRun(), "s-nobody", "Hello?"),
  },
  {
    fixture: "chat.send.noPersona",
    status: 422,
    // contractCases() takes Ana's persona away.
    produce: async (h) => h.ask(await h.newRun(), "s-ana", "Hello?"),
  },
  {
    fixture: "chat.send.noMessagesLeft",
    status: 409,
    produce: async (h) => {
      // A fresh player asks Ben every question allowed, a few runs at a time
      // because of the rate limit, then one more.
      const api = h.anon();
      await h.register("chatcap", api);
      let runId;
      for (let i = 0; i < MESSAGE_CAP; i++) {
        if (i % QUESTIONS_PER_MINUTE === 0) runId = await h.newRun(api);
        const res = await h.ask(runId, "s-ben", `Question ${i}`, api);
        assert.strictEqual(res.status, 200, `question ${i}`);
      }
      return h.ask(await h.newRun(api), "s-ben", "One more?", api);
    },
  },
  {
    fixture: "chat.send.rateLimited",
    status: 429,
    produce: async (h) => {
      const runId = await h.newRun();
      for (let i = 0; i < QUESTIONS_PER_MINUTE; i++) await h.ask(runId, "s-ben", `Quick ${i}`);
      return h.ask(runId, "s-ben", "Too quick");
    },
  },
  {
    fixture: "chat.send.chatUnavailable",
    status: 503,
    produce: async (h) => {
      contractChat.fail = true;
      try {
        return await h.ask(await h.newRun(), "s-ben", "Are you there?");
      } finally {
        contractChat.fail = false;
      }
    },
  },
  {
    fixture: "chat.history.ok",
    status: 200,
    produce: async (h) => {
      // One exchange, so the messages list isn't empty.
      const runId = await h.newRun();
      await h.ask(runId, "s-ben", "Where were you?");
      return h.player.call("GET", `/runs/${runId}/chat/s-ben`);
    },
  },
  {
    fixture: "chat.history.noSuspect",
    status: 404,
    produce: async (h) => h.player.call("GET", `/runs/${await h.newRun()}/chat/s-nobody`),
  },
  {
    fixture: "chat.history.noPersona",
    status: 422,
    produce: async (h) => h.player.call("GET", `/runs/${await h.newRun()}/chat/s-ana`),
  },
];

function contractCases() {
  const cases = loadTestCases();
  const base = cases.get("_test");
  // Ana can't be chatted with, for the noPersona outcomes.
  const { "s-ana": _ana, ...personas } = base.secret.personas;
  cases.set("_test", { ...base, secret: { ...base.secret, personas } });
  cases.set(LOCKED_CASE, {
    ...base,
    public: { ...base.public, id: LOCKED_CASE, number: base.public.number + 1, title: "The locked test case." },
  });
  return cases;
}

function fixtureNames() {
  return fs.readdirSync(FIXTURES_DIR)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length))
    .sort();
}

// --- No database needed ---

test("every fixture has a contract test (or a reason in SKIPPED)", () => {
  const files = fixtureNames();
  const covered = CONTRACTS.map((entry) => entry.fixture);
  const skipped = Object.keys(SKIPPED);

  const missing = files.filter((name) => !covered.includes(name) && !skipped.includes(name));
  assert.deepStrictEqual(missing, [], "add an entry to CONTRACTS in contract.test.js for these fixtures");

  const stale = [...covered, ...skipped].filter((name) => !files.includes(name));
  assert.deepStrictEqual(stale, [], "these entries name a fixture file that doesn't exist");

  const twice = covered.filter((name, i) => covered.indexOf(name) !== i || skipped.includes(name));
  assert.deepStrictEqual(twice, [], "each fixture should be covered once, or skipped, not both");
});

// --- Database-backed ---

test("real responses match their fixtures", { skip: SKIP_DB }, async (t) => {
  const db = require("../db/pool");
  const created = [];
  t.after(async () => {
    if (created.length) await db.query("DELETE FROM users WHERE email = ANY($1)", [created]);
    await db.getPool().end();
  });

  const base = await startApp(t, { cases: contractCases(), locals: { chatProvider: contractChat } });

  // The helpers each entry's produce() gets.
  const h = {
    anon: () => client(base),
    // Registers a new account on api (a fresh client by default) and signs it in.
    async register(label, api = client(base)) {
      const email = uniqueEmail(label);
      created.push(email);
      return api.call("POST", "/auth/register", { displayName: label, email, password: PASSWORD });
    },
    async newRun(api = h.player, mode = "story") {
      const res = await api.call("POST", "/cases/_test/runs", { mode });
      assert.strictEqual(res.status, 201, "starting a run");
      return res.body.runId;
    },
    saveClue: (runId, clueId) => h.player.call("POST", `/runs/${runId}/clues`, { token: tokens.token(runId, clueId) }),
    link: (runId, clueId, suspectId) => h.player.call("PUT", `/runs/${runId}/links`, { clueId, suspectId }),
    accuse: (runId, suspectId) => h.player.call("POST", `/runs/${runId}/accusation`, { suspectId }),
    ask: (runId, suspectId, message, api = h.player) => api.call("POST", `/runs/${runId}/chat`, { suspectId, message }),
  };

  // One signed-in player for most entries.
  h.player = client(base);
  const registered = await h.register("player", h.player);
  assert.strictEqual(registered.status, 201, "registering the test player");
  h.playerEmail = registered.body.player.email;

  for (const entry of CONTRACTS) {
    await t.test(`${entry.fixture} (${entry.status})`, async () => {
      const expected = fixture(entry.fixture);
      const res = await entry.produce(h);

      assert.strictEqual(res.status, entry.status, JSON.stringify(res.body));
      // An error fixture must also be the same error, not just the same shape.
      if (expected.error) assert.strictEqual(res.body.error?.code, expected.error.code);
      assert.deepStrictEqual(shapeDiff(res.body, expected, entry.allow), []);
    });
  }
});
