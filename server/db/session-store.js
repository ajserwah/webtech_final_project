// Login sessions kept in the sessions table (see schema.sql), so a server
// restart doesn't sign everyone out. A small express-session store written
// here instead of adding connect-pg-simple; it uses the same table shape.
// Plugged in by server/api/session.js when DATABASE_URL is set.
// express-session calls these methods with Node-style callbacks
// (callback(err, value)), so each one runs a promise and reports back that way.
const session = require("express-session");
const db = require("./pool");

const DAY_MS = 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 15 * 60 * 1000;

// When the session should expire: the cookie's own expiry, or a day from now
// for a cookie without one.
function expiryOf(sess) {
  const expires = sess?.cookie?.expires;
  return expires ? new Date(expires) : new Date(Date.now() + DAY_MS);
}

// Extending session.Store gives the helper methods express-session expects
// (such as regenerate); we only write the storage parts.
class PgSessionStore extends session.Store {
  // options.pruneMs: how often expired rows are deleted (0 turns it off).
  constructor(options = {}) {
    super();
    const pruneMs = options.pruneMs ?? PRUNE_EVERY_MS;
    this.timer = null;
    if (pruneMs > 0) {
      this.timer = setInterval(() => {
        this.prune().catch((err) => console.error("Could not delete expired sessions:", err.message));
      }, pruneMs);
      // Never keep the process alive just for this.
      this.timer.unref();
    }
  }

  // Expired rows count as missing.
  get(sid, callback) {
    db.query("SELECT sess FROM sessions WHERE sid = $1 AND expire > NOW()", [sid])
      .then(({ rows }) => callback(null, rows[0] ? rows[0].sess : null))
      .catch(callback);
  }

  set(sid, sess, callback) {
    db.query(
      // Insert a new session, or replace the one with this sid ("upsert").
      // to_timestamp takes seconds since 1970, hence the / 1000.
      `INSERT INTO sessions (sid, sess, expire) VALUES ($1, $2, to_timestamp($3))
       ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`,
      [sid, JSON.stringify(sess), expiryOf(sess).getTime() / 1000],
    )
      .then(() => callback?.(null))
      .catch((err) => callback?.(err));
  }

  destroy(sid, callback) {
    db.query("DELETE FROM sessions WHERE sid = $1", [sid])
      .then(() => callback?.(null))
      .catch((err) => callback?.(err));
  }

  // Pushes the expiry forward when a cookie is reused (rolling expiry). The
  // browser's cookie rolls too (rolling: true in server/api/session.js).
  touch(sid, sess, callback) {
    db.query("UPDATE sessions SET expire = to_timestamp($2) WHERE sid = $1 AND expire > NOW()", [
      sid,
      expiryOf(sess).getTime() / 1000,
    ])
      .then(() => callback?.(null))
      .catch((err) => callback?.(err));
  }

  // clear and length are optional parts of the store interface: nothing in the
  // game calls them, but they make the store complete.
  clear(callback) {
    db.query("DELETE FROM sessions")
      .then(() => callback?.(null))
      .catch((err) => callback?.(err));
  }

  length(callback) {
    db.query("SELECT COUNT(*)::int AS n FROM sessions WHERE expire > NOW()")
      .then(({ rows }) => callback(null, rows[0].n))
      .catch(callback);
  }

  // Deletes expired rows. Returns how many went.
  async prune() {
    const { rowCount } = await db.query("DELETE FROM sessions WHERE expire <= NOW()");
    return rowCount;
  }

  // Stops the prune timer (tests, shutdown).
  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { PgSessionStore };
