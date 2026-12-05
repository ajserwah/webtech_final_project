// Creates the tables from schema.sql. Safe to run again.
// Usage: npm run db:setup
// Run it once on a new database, and again after schema.sql changes. On Render
// it runs before each start of the game service (render.yaml).
const fs = require("fs");
const path = require("path");

// Read .env if there is one (built into Node, no dotenv needed).
try {
  process.loadEnvFile(path.join(__dirname, "..", "..", ".env"));
} catch {
  // No .env file: use the environment as it is.
}

const { getPool } = require("./pool");

async function setup() {
  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  const pool = getPool();
  try {
    // The whole file goes in one query: pg runs several statements when no
    // params are given.
    await pool.query(sql);
    console.log("Database schema is ready.");
  } finally {
    // Close the pool so the script can exit.
    await pool.end();
  }
}

setup().catch((err) => {
  console.error("Database setup failed:", err.message);
  process.exitCode = 1;
});
