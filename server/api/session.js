// Login sessions for the game origin (never the sites origin).
const session = require("express-session");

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

// Uses express-session's default in-memory store for now: sessions are lost on
// restart and it is not meant for production. The sessions table in
// server/db/schema.sql matches connect-pg-simple, but adding that store needs
// group agreement first.
function createSession(env = process.env) {
  return session({
    name: COOKIE_NAME,
    secret: sessionSecret(env),
    resave: false,
    saveUninitialized: false,
    cookie: { ...cookieOptions(env), maxAge: WEEK_MS },
  });
}

module.exports = { createSession, sessionSecret, cookieOptions, COOKIE_NAME };
