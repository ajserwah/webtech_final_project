// Tests for register, login, logout and GET /me, plus the session cookie's
// flags and the session secret rules.
const test = require("node:test");
const assert = require("node:assert");
const { SKIP_DB, startApp, client, fixture, shape, uniqueEmail } = require("./app-for-tests");
const { sessionSecret } = require("./session");

// --- No database needed ---

test("SESSION_SECRET is required in production", () => {
  assert.throws(() => sessionSecret({ NODE_ENV: "production" }), /SESSION_SECRET/);
  assert.strictEqual(sessionSecret({ NODE_ENV: "production", SESSION_SECRET: "s" }), "s");
});

test("SESSION_SECRET falls back with a warning in development", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  assert.strictEqual(typeof sessionSecret({}), "string");
  assert.strictEqual(warn.mock.callCount(), 1);
});

test("GET /api/me without a session is 401 signedOut", async (t) => {
  const api = client(await startApp(t));
  const res = await api.call("GET", "/me");
  assert.strictEqual(res.status, 401);
  assert.deepStrictEqual(res.body, fixture("me.get.signedOut"));
});

test("POST /api/auth/logout works when signed out", async (t) => {
  const api = client(await startApp(t));
  const res = await api.call("POST", "/auth/logout");
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.body, fixture("auth.logout.ok"));
});

test("register rejects bad bodies before touching the database", async (t) => {
  const api = client(await startApp(t));
  const good = { displayName: "Kofi", email: "kofi@example.com", password: "longenough" };
  const bad = [
    {},
    { ...good, displayName: "   " },
    { ...good, displayName: "x".repeat(41) },
    { ...good, email: "not-an-email" },
    { ...good, password: "short" },
    { ...good, password: "x".repeat(73) },
    { ...good, extra: true },
  ];
  for (const body of bad) {
    const res = await api.call("POST", "/auth/register", body);
    assert.strictEqual(res.status, 400, JSON.stringify(body));
    assert.strictEqual(res.body.error.code, "badBody");
  }
});

test("login rejects bad bodies", async (t) => {
  const api = client(await startApp(t));
  const res = await api.call("POST", "/auth/login", { email: "a@b.co" });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.body.error.code, "badBody");
});

// --- Database-backed ---

test("accounts and sessions", { skip: SKIP_DB }, async (t) => {
  const db = require("../db/pool");
  const created = [];
  t.after(async () => {
    if (created.length) await db.query("DELETE FROM users WHERE email = ANY($1)", [created]);
    await db.getPool().end();
  });

  const base = await startApp(t);
  const email = uniqueEmail("kofi");
  created.push(email);
  const password = "correct horse";

  await t.test("register signs in and matches the fixture", async () => {
    const api = client(base);
    const res = await api.call("POST", "/auth/register", {
      displayName: "  Kofi Mensah ",
      email: email.toUpperCase(),
      password,
    });
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(shape(res.body), shape(fixture("auth.register.ok")));
    assert.strictEqual(res.body.player.displayName, "Kofi Mensah");
    assert.strictEqual(res.body.player.email, email);
    assert.ok(api.cookie, "sets cc.sid");
    assert.match(res.setCookie, /HttpOnly/i);
    assert.match(res.setCookie, /SameSite=Lax/i);

    const me = await api.call("GET", "/me");
    assert.strictEqual(me.status, 200);
    assert.deepStrictEqual(shape(me.body.player), shape(fixture("me.get.ok").player));
    assert.deepStrictEqual(me.body.player, res.body.player);
    assert.deepStrictEqual(me.body.badges, [], "a new player has no badges");

    // Earned badges come back newest first, in the fixture's shape.
    const id = res.body.player.id;
    await db.query(
      `INSERT INTO badges (user_id, badge_id, earned_at) VALUES
         ($1, 'first-case', '2026-11-21T10:30:00Z'), ($1, 'no-hints', '2026-11-22T09:00:00Z')`,
      [id],
    );
    const withBadges = await api.call("GET", "/me");
    assert.deepStrictEqual(shape(withBadges.body), shape(fixture("me.get.ok")));
    assert.deepStrictEqual(withBadges.body.badges, [
      { badgeId: "no-hints", earnedAt: "2026-11-22T09:00:00.000Z" },
      { badgeId: "first-case", earnedAt: "2026-11-21T10:30:00.000Z" },
    ]);
  });

  await t.test("stores a bcrypt hash, not the password", async () => {
    const { rows } = await db.query("SELECT password_hash FROM users WHERE email = $1", [email]);
    assert.match(rows[0].password_hash, /^\$2[aby]\$12\$/);
  });

  await t.test("duplicate email (any case) is 409 emailTaken", async () => {
    const res = await client(base).call("POST", "/auth/register", {
      displayName: "Someone Else",
      email: email.toUpperCase(),
      password: "another password",
    });
    assert.strictEqual(res.status, 409);
    assert.deepStrictEqual(res.body, fixture("auth.register.emailTaken"));
  });

  await t.test("login matches the fixture and regenerates the session", async () => {
    const api = client(base);
    await api.call("GET", "/me"); // no cookie yet
    const res = await api.call("POST", "/auth/login", { email: " " + email.toUpperCase(), password });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(shape(res.body), shape(fixture("auth.login.ok")));
    const first = api.cookie;

    const again = await api.call("POST", "/auth/login", { email, password });
    assert.strictEqual(again.status, 200);
    assert.notStrictEqual(api.cookie, first, "a new session id on each login");
  });

  await t.test("the cookie rolls: each signed-in request sends it again with a fresh week", async () => {
    const api = client(base);
    await api.call("POST", "/auth/login", { email, password });
    const me = await api.call("GET", "/me");
    assert.strictEqual(me.status, 200);
    assert.ok(me.setCookie, "GET /me sends cc.sid again");
    const expires = Date.parse(me.setCookie.match(/Expires=([^;]+)/i)[1]);
    const week = 7 * 24 * 60 * 60 * 1000;
    assert.ok(Math.abs(expires - (Date.now() + week)) < 60 * 1000, "expires a week from now");

    // Signed out, nothing is stored, so no cookie is sent.
    const signedOut = await client(base).call("GET", "/me");
    assert.strictEqual(signedOut.setCookie, undefined);
  });

  await t.test("wrong password and unknown email give the same 401 badLogin", async () => {
    const api = client(base);
    const wrong = await api.call("POST", "/auth/login", { email, password: "wrong password" });
    const unknown = await api.call("POST", "/auth/login", { email: uniqueEmail("nobody"), password });
    assert.strictEqual(wrong.status, 401);
    assert.deepStrictEqual(wrong.body, fixture("auth.login.badLogin"));
    assert.deepStrictEqual(unknown.body, wrong.body);
    assert.strictEqual(api.cookie, null);
  });

  await t.test("logout ends the session", async () => {
    const api = client(base);
    await api.call("POST", "/auth/login", { email, password });
    const old = api.cookie;
    const res = await api.call("POST", "/auth/logout");
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, fixture("auth.logout.ok"));

    // Even replaying the old cookie no longer works.
    const replay = await fetch(base + "/api/me", { headers: { Cookie: old } });
    assert.strictEqual(replay.status, 401);
  });

  await t.test("a session for a deleted account is signedOut", async () => {
    const api = client(base);
    const gone = uniqueEmail("gone");
    await api.call("POST", "/auth/register", { displayName: "Gone", email: gone, password });
    await db.query("DELETE FROM users WHERE email = $1", [gone]);
    const me = await api.call("GET", "/me");
    assert.strictEqual(me.status, 401);
    assert.strictEqual(me.body.error.code, "signedOut");
  });
});
