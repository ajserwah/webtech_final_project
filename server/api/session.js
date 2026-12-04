// Login sessions for the game origin (never the sites origin).
const session = require("express-session");
const { PgSessionStore } = require("../db/session-store");

const COOKIE_NAME = "cc.sid";
const DEV_SECRET = "case-closed-dev-only-session-secret";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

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
    resave: false,
    saveUninitialized: false,
    cookie: { ...cookieOptions(env), maxAge: WEEK_MS },
  });
}

module.exports = { createSession, sessionSecret, sessionStore, cookieOptions, COOKIE_NAME };
