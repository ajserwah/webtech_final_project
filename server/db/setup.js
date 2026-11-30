// Creates the tables from schema.sql. Safe to run again.
// Usage: npm run db:setup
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
    await pool.query(sql);
    console.log("Database schema is ready.");
  } finally {
    await pool.end();
  }
}

setup().catch((err) => {
  console.error("Database setup failed:", err.message);
  process.exitCode = 1;
});
