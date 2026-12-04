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

function query(text, params) {
  return getPool().query(text, params);
}

module.exports = { getPool, query };
