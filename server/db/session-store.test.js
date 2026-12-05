// Tests for the Postgres session store: logins survive a restart, expired
// sessions count as gone, and pruning. Needs TEST_DATABASE_URL.
const test = require("node:test");
const assert = require("node:assert");
const session = require("express-session");
const { TEST_DB, SKIP_DB, startApp, client, uniqueEmail } = require("../api/app-for-tests");
const { sessionStore } = require("../api/session");
const { PgSessionStore } = require("./session-store");
const db = require("./pool");

const PASSWORD = "password123";

// The session id inside a cc.sid cookie value ("cc.sid=s%3A<sid>.<signature>").
function sidOf(cookie) {
  const value = decodeURIComponent(cookie.slice("cc.sid=".length));
  return value.slice(2, value.lastIndexOf("."));
}

// A store with no prune timer, closed when the test ends.
function newStore(t) {
  const store = new PgSessionStore({ pruneMs: 0 });
  t.after(() => store.close());
  return store;
}

// Callback store methods as promises.
function call(store, method, ...args) {
  return new Promise((resolve, reject) => {
    store[method](...args, (err, value) => (err ? reject(err) : resolve(value)));
  });
}

if (TEST_DB) test.after(() => db.getPool().end());

// --- No database needed ---

test("sessions use the database when DATABASE_URL is set", () => {
  const store = sessionStore({ DATABASE_URL: "postgres://localhost/unused" });
  store.close();
  assert.ok(store instanceof PgSessionStore);
  assert.ok(store instanceof session.Store);
});

test("without DATABASE_URL, development uses the in-memory store", () => {
  assert.strictEqual(sessionStore({}), undefined);
});

test("without DATABASE_URL, production refuses to start", () => {
  assert.throws(() => sessionStore({ NODE_ENV: "production" }), /DATABASE_URL/);
});

// --- Database-backed ---

test("a login survives a restart (fresh app and store)", { skip: SKIP_DB }, async (t) => {
  const email = uniqueEmail("restart");
  t.after(() => db.query("DELETE FROM users WHERE email = $1", [email]));

  const before = client(await startApp(t, { store: newStore(t) }));
  const registered = await before.call("POST", "/auth/register", { displayName: "Restart", email, password: PASSWORD });
  assert.strictEqual(registered.status, 201);

  // A second app with its own store: nothing shared but the database.
  const base = await startApp(t, { store: newStore(t) });
  const me = await fetch(base + "/api/me", { headers: { Cookie: before.cookie } });
  assert.strictEqual(me.status, 200);
  assert.strictEqual((await me.json()).player.email, email);
});

test("logout deletes the session row", { skip: SKIP_DB }, async (t) => {
  const email = uniqueEmail("logout-row");
  t.after(() => db.query("DELETE FROM users WHERE email = $1", [email]));

  const api = client(await startApp(t, { store: newStore(t) }));
  await api.call("POST", "/auth/register", { displayName: "Logout", email, password: PASSWORD });
  const sid = sidOf(api.cookie);
  const count = async () => (await db.query("SELECT 1 FROM sessions WHERE sid = $1", [sid])).rowCount;
  assert.strictEqual(await count(), 1);

  const res = await api.call("POST", "/auth/logout");
  assert.strictEqual(res.status, 200);
  assert.strictEqual(await count(), 0);
});

test("expired sessions are not returned, and prune deletes them", { skip: SKIP_DB }, async (t) => {
  const store = newStore(t);
  const sid = "test-expired-" + Date.now();
  t.after(() => db.query("DELETE FROM sessions WHERE sid = $1", [sid]));

  const past = new Date(Date.now() - 60 * 1000).toISOString();
  await call(store, "set", sid, { cookie: { expires: past }, userId: 1 });
  assert.strictEqual(await call(store, "get", sid), null);

  // touch must not bring an expired session back.
  await call(store, "touch", sid, { cookie: { expires: new Date(Date.now() + 60 * 1000).toISOString() } });
  assert.strictEqual(await call(store, "get", sid), null);

  assert.ok((await store.prune()) >= 1);
  assert.strictEqual((await db.query("SELECT 1 FROM sessions WHERE sid = $1", [sid])).rowCount, 0);
});

test("set, get, touch and destroy round-trip", { skip: SKIP_DB }, async (t) => {
  const store = newStore(t);
  const sid = "test-live-" + Date.now();
  t.after(() => db.query("DELETE FROM sessions WHERE sid = $1", [sid]));

  const soon = new Date(Date.now() + 60 * 1000);
  await call(store, "set", sid, { cookie: { expires: soon.toISOString() }, userId: 7 });
  assert.strictEqual((await call(store, "get", sid)).userId, 7);

  const later = new Date(Date.now() + 60 * 60 * 1000);
  await call(store, "touch", sid, { cookie: { expires: later.toISOString() } });
  const { rows } = await db.query("SELECT expire > NOW() + interval '30 minutes' AS moved FROM sessions WHERE sid = $1", [sid]);
  assert.strictEqual(rows[0].moved, true);

  await call(store, "destroy", sid);
  assert.strictEqual(await call(store, "get", sid), null);
});
