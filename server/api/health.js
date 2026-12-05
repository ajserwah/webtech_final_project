// Health check for the hosting platform: GET /api/health.
// 200 { ok: true } when the server is up and, if a database is set, it answers.
// Render calls it (healthCheckPath in render.yaml) and restarts the service
// when it keeps failing.
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");

const router = express.Router();

router.get("/health", async (req, res) => {
  if (process.env.DATABASE_URL) {
    try {
      // Cheapest possible query: only checks that the database answers.
      await db.query("SELECT 1");
    } catch (err) {
      console.error("Health check: database did not answer:", err.message);
      throw new ApiError(503, "dbUnavailable", "The database is not answering.");
    }
  }
  res.json({ ok: true });
});

module.exports = router;
