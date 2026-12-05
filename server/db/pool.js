// The one Postgres connection pool for the whole server. Every route and the
// session store call query() here; transactions (hints, accusation, chat)
// borrow a single client with getPool().connect() instead, because BEGIN and
// COMMIT must go over the same connection.
const { Pool } = require("pg");

let pool = null;

// Create the pool on first use so the server can start without a database.
function getPool() {
  if (pool) return pool;
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set. Add it to your .env file (see README, Database).");
  }
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  return pool;
}

// Always pass values as params ($1, $2, ...), never pasted into the SQL text:
// pg sends them separately, so player input can't change the query.
function query(text, params) {
  return getPool().query(text, params);
}

module.exports = { getPool, query };
