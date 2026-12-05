// Accounts and sessions: register, log in, log out, and who am I.
// Used by the sign-in page (web/js/sign-in.js) and by every page that shows
// who is signed in. requireUser is exported for every other route that needs
// a player. Express 5 passes errors thrown in async handlers to errorHandler,
// so routes here just throw ApiErrors.
const express = require("express");
const bcrypt = require("bcrypt");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { validate } = require("./validate");
const { COOKIE_NAME, cookieOptions } = require("./session");

// Cost 12 makes each hash take a noticeable fraction of a second: slow enough to
// make guessing stolen hashes expensive, quick enough for one login.
const BCRYPT_COST = 12;
const PASSWORD_MIN = 8;
const PASSWORD_MAX_BYTES = 72; // bcrypt ignores anything past 72 bytes
const NAME_MAX = 40;
const EMAIL_MAX = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; // something@something.something, no spaces; the real check is that mail arrives.

const router = express.Router();

function badBody(message) {
  return new ApiError(400, "badBody", message);
}

function badLogin() {
  return new ApiError(401, "badLogin", "That email and password don't match an account.");
}

function signedOut() {
  return new ApiError(401, "signedOut", "Sign in to continue.");
}

// Database row (snake_case) to the API's player shape (camelCase). The password
// hash never leaves this file.
function toPlayer(row) {
  return { id: row.id, displayName: row.display_name, email: row.email };
}

// Emails are stored trimmed and lower-case so "Ama@X.com" and "ama@x.com" are
// the same account.
function normaliseEmail(value) {
  const email = value.trim().toLowerCase();
  if (email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) {
    throw badBody("email must be a valid email address.");
  }
  return email;
}

// Byte length, not character length: bcrypt counts bytes, and a long password
// made of emoji or accented letters could pass a character check yet be cut off.
function checkPassword(password) {
  if (password.length < PASSWORD_MIN) {
    throw badBody(`password must be at least ${PASSWORD_MIN} characters.`);
  }
  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
    throw badBody(`password must be at most ${PASSWORD_MAX_BYTES} bytes long.`);
  }
}

// express-session uses callbacks; these wrap the ones we need.
function regenerate(req) {
  return new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
}

function save(req) {
  return new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
}

function destroy(req) {
  return new Promise((resolve, reject) => req.session.destroy((err) => (err ? reject(err) : resolve())));
}

// A new session id on every sign-in, so an id set before login can't be reused.
async function signIn(req, userId) {
  await regenerate(req);
  req.session.userId = userId;
  await save(req);
}

// Compared against when the email is unknown, so both failures take about as long.
// Without this, "unknown email" would answer fast and "wrong password" slow,
// which would tell an attacker which emails have accounts. Made once, lazily.
let dummyHash = null;
function getDummyHash() {
  if (!dummyHash) dummyHash = bcrypt.hash("not-a-real-password", BCRYPT_COST);
  return dummyHash;
}

// For any route that needs a signed-in player. Sets req.user ({ id, displayName, email }).
async function requireUser(req, res, next) {
  const userId = req.session?.userId;
  if (!userId) throw signedOut();

  const { rows } = await db.query("SELECT id, display_name, email FROM users WHERE id = $1", [userId]);
  if (rows.length === 0) {
    // The account is gone: drop the stale session.
    await destroy(req);
    throw signedOut();
  }
  req.user = toPlayer(rows[0]);
  next();
}

// POST /api/auth/register: make an account and sign straight in.
router.post("/auth/register", async (req, res) => {
  const body = validate(req.body, { displayName: "string", email: "string", password: "string" });
  const displayName = body.displayName.trim();
  if (displayName.length > NAME_MAX) {
    throw badBody(`displayName must be 1 to ${NAME_MAX} characters.`);
  }
  const email = normaliseEmail(body.email);
  checkPassword(body.password);

  const passwordHash = await bcrypt.hash(body.password, BCRYPT_COST);
  // ON CONFLICT: the unique email index decides "taken" in one step, so two
  // sign-ups at the same moment can't both win. No row back means the email
  // was taken.
  const { rows } = await db.query(
    `INSERT INTO users (display_name, email, password_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING
     RETURNING id, display_name, email`,
    [displayName, email, passwordHash],
  );
  if (rows.length === 0) {
    throw new ApiError(409, "emailTaken", "An account with that email already exists. Try logging in.");
  }

  await signIn(req, rows[0].id);
  res.status(201).json({ player: toPlayer(rows[0]) });
});

// POST /api/auth/login: check email and password, then start a session.
// The same badLogin error for a wrong email and a wrong password, on purpose.
router.post("/auth/login", async (req, res) => {
  const body = validate(req.body, { email: "string", password: "string" });
  const email = body.email.trim().toLowerCase();

  const { rows } = await db.query(
    "SELECT id, display_name, email, password_hash FROM users WHERE email = $1",
    [email],
  );
  const user = rows[0];
  const ok = await bcrypt.compare(body.password, user ? user.password_hash : await getDummyHash());
  if (!user || !ok) throw badLogin();

  await signIn(req, user.id);
  res.json({ player: toPlayer(user) });
});

// Always succeeds, even when nobody is signed in.
router.post("/auth/logout", async (req, res) => {
  validate(req.body, {});
  if (req.session) await destroy(req);
  res.clearCookie(COOKIE_NAME, cookieOptions());
  res.json({ ok: true });
});

// Badge ids only: names, art and the rules for earning them live in code.
// GET /api/me: the signed-in player and the badges they have earned.
router.get("/me", requireUser, async (req, res) => {
  const { rows } = await db.query(
    "SELECT badge_id, earned_at FROM badges WHERE user_id = $1 ORDER BY earned_at DESC, badge_id",
    [req.user.id],
  );
  res.json({
    player: req.user,
    badges: rows.map((row) => ({ badgeId: row.badge_id, earnedAt: row.earned_at.toISOString() })),
  });
});

module.exports = { router, requireUser };
