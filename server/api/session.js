// Login sessions for the game origin (never the sites origin).
// Mounted once in server/index.js. After login, req.session.userId holds the
// player's id (set in auth.js); every route that needs a player reads it there.
// The cookie belongs to the game origin only, so case pages on the sites origin
// can never read or send it.
const session = require("express-session");
const { PgSessionStore } = require("../db/session-store");

const COOKIE_NAME = "cc.sid";
const DEV_SECRET = "case-closed-dev-only-session-secret";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// The secret signs the session cookie so a player can't forge another id.
// Production refuses to start without a real one.
function sessionSecret(env = process.env) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  if (env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET is not set. It is required in production (see .env.example).");
  }
  console.warn("SESSION_SECRET is not set: using an insecure development secret. Add it to your .env.");
  return DEV_SECRET;
}

// Shared by the session cookie and by logout, which clears the same cookie.
function cookieOptions(env = process.env) {
  return {
    // httpOnly: page JavaScript can't read the cookie, so a script can't steal it.
    // sameSite lax: other sites can't send it with their own form posts or fetches,
    // but following a normal link to the game still keeps you logged in.
    // secure: HTTPS only, in production (local development is plain http).
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
  };
}

// Where sessions are kept: the sessions table when DATABASE_URL is set, so
// logins survive a restart (server/db/session-store.js). Without a database
// (some tests, a quick local run) it falls back to express-session's in-memory
// store, which is lost on restart and not allowed in production.
function sessionStore(env = process.env) {
  if (env.DATABASE_URL) return new PgSessionStore();
  if (env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is not set. It is required in production to keep logins (see .env.example).");
  }
  return undefined;
}

// options.store swaps in another store (tests).
function createSession(env = process.env, options = {}) {
  return session({
    name: COOKIE_NAME,
    secret: sessionSecret(env),
    store: options.store ?? sessionStore(env),
    // resave false: don't rewrite an unchanged session on every request.
    // saveUninitialized false: no cookie or stored row until someone logs in.
    // rolling: every response to a signed-in player sends the cookie again
    // with a fresh week, matching the store's touch(), so an active player
    // isn't signed out 7 days after logging in.
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { ...cookieOptions(env), maxAge: WEEK_MS },
  });
}

module.exports = { createSession, sessionSecret, sessionStore, cookieOptions, COOKIE_NAME };
