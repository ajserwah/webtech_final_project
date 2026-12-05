// Suspect chat: ask a suspect a question, and read the conversation so far.
// The contract (every outcome and its status) is in fixtures/README.md.
//
// The AI comes from req.app.locals.chatProvider (see server/chat/provider.js);
// null means chat is off. Tests put their own provider there.
// Used by the suspect chat panel (web/js/pieces/suspect-chat.js). Each suspect
// who has a persona in secret.json can be questioned; the AI plays them, hides
// what the persona says to hide, and slips when asked the right kind of
// question. The prompt is built in server/chat/prompt.js.
const express = require("express");
const db = require("../db/pool");
const { ApiError } = require("./errors");
const { validate } = require("./validate");
const { requireUser } = require("./auth");
const { findOwnRun } = require("./runs");
const { runClosed } = require("./hints");
const { createRateLimiter } = require("./rate-limit");
const { buildSystemPrompt, buildMessages, cleanReply } = require("../chat/prompt");

// Questions a player may ask in a case, to all its suspects together, counted
// across every run of that case (the group's decision, 4 Dec 2026).
const MESSAGE_CAP = 20;
const MAX_QUESTION_LENGTH = 500;
// How long to wait for the AI before giving up with chatUnavailable.
const TIMEOUT_MS = 20_000;

// Questions per run per minute, so nobody scripts the AI.
const QUESTIONS_PER_MINUTE = 5;
const limiter = createRateLimiter({ limit: QUESTIONS_PER_MINUTE, windowMs: 60_000 });

const router = express.Router();

function noSuspect(status) {
  return new ApiError(status, "noSuspect", "There's no suspect by that name in this case.");
}

function noPersona() {
  return new ApiError(422, "noPersona", "This suspect isn't answering questions. Their statement is all you'll get.");
}

function noMessagesLeft() {
  return new ApiError(409, "noMessagesLeft", "You've used all your questions for this case. The evidence will have to do the rest.");
}

function chatUnavailable() {
  return new ApiError(503, "chatUnavailable", "The suspect can't talk right now. Try again in a moment.");
}

// The suspect and their persona, or the error the contract gives.
// noSuspect is 422 for a body field (POST) and 404 for an address (GET).
function findChatSuspect(cases, caseId, suspectId, missingStatus) {
  const pkg = cases?.get(caseId);
  const suspect = pkg?.public.suspects.find((s) => s.id === suspectId);
  if (!suspect) throw noSuspect(missingStatus);
  const persona = pkg.secret.personas?.[suspectId];
  if (!persona) throw noPersona();
  return { caseFile: pkg.public, suspect, persona };
}

// Questions this player has asked in this case: every suspect, every run.
async function questionsAsked(queryable, userId, caseId) {
  const { rows } = await queryable.query(
    `SELECT count(*)::int AS count
       FROM chat_messages m JOIN runs r ON r.id = m.run_id
      WHERE r.user_id = $1 AND r.case_id = $2 AND m.role = 'player'`,
    [userId, caseId],
  );
  return rows[0].count;
}

// One suspect's messages in this run, oldest first. queryable is either the
// pool or a transaction client, so it can be used inside or outside a lock.
async function conversation(queryable, runId, suspectId) {
  const { rows } = await queryable.query(
    "SELECT role, text FROM chat_messages WHERE run_id = $1 AND suspect_id = $2 ORDER BY id",
    [runId, suspectId],
  );
  return rows;
}

// Rejects after ms, so a provider that ignores the abort signal can't hang a request.
// Whichever settles first wins: the reply, or the timer. On timeout the
// controller also tells the provider to stop the request.
function withTimeout(promise, ms, controller) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`the AI took longer than ${ms} ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// POST /api/runs/:runId/chat with { suspectId, message }: ask one question.
// Answers { reply, messagesLeft }.
router.post("/runs/:runId/chat", requireUser, async (req, res) => {
  const run = await findOwnRun(req.params.runId, req.user.id);
  if (run.status === "closed") throw runClosed();

  const { allowed, retryAfter } = limiter.hit(run.id);
  if (!allowed) {
    res.set("Retry-After", String(retryAfter));
    throw new ApiError(429, "rateLimited", "Too many questions in a row. Wait a minute, then try again.");
  }

  const body = validate(req.body, { suspectId: "string", message: "string" });
  const question = body.message.trim();
  if (question.length > MAX_QUESTION_LENGTH) {
    throw new ApiError(400, "badBody", `message must be at most ${MAX_QUESTION_LENGTH} characters.`);
  }
  const { caseFile, suspect, persona } = findChatSuspect(req.app.locals.cases, run.case_id, body.suspectId, 422);

  const provider = req.app.locals.chatProvider;
  if (!provider) throw chatUnavailable();

  // Check the cap and record the question in one transaction, locked per
  // player and case, so two quick questions (to any suspects) can't both take
  // the last place. The AI is called after the commit, so no lock is held
  // while waiting; if it fails, the question is taken back out.
  const client = await db.getPool().connect();
  let asked;
  let history;
  let questionId;
  try {
    await client.query("BEGIN");
    // An advisory lock is a named lock that guards no row: here the name is
    // "chat:<player>:<case>", hashed to the number Postgres wants. It is freed at
    // COMMIT or ROLLBACK. Needed because the cap counts across every run of the
    // case, so no single row could be locked instead.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`chat:${req.user.id}:${run.case_id}`]);
    const status = await client.query("SELECT status FROM runs WHERE id = $1", [run.id]);
    if (status.rows[0]?.status !== "active") throw runClosed();

    asked = await questionsAsked(client, req.user.id, run.case_id);
    if (asked >= MESSAGE_CAP) throw noMessagesLeft();

    history = await conversation(client, run.id, suspect.id);
    const inserted = await client.query(
      "INSERT INTO chat_messages (run_id, suspect_id, role, text) VALUES ($1, $2, 'player', $3) RETURNING id",
      [run.id, suspect.id, question],
    );
    questionId = inserted.rows[0].id;
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  let reply;
  try {
    const controller = new AbortController();
    // Tests set chatTimeoutMs to something short.
    const timeoutMs = req.app.locals.chatTimeoutMs ?? TIMEOUT_MS;
    const text = await withTimeout(
      provider.reply({
        system: buildSystemPrompt(caseFile, suspect, persona),
        messages: buildMessages(history, question),
        signal: controller.signal,
      }),
      timeoutMs,
      controller,
    );
    reply = cleanReply(text);
    if (!reply) throw new Error("the AI sent back an empty reply");
  } catch (err) {
    console.warn(`Suspect chat failed (${provider.name ?? "provider"}, ${run.case_id}/${suspect.id}): ${err.message}`);
    // Hand the question back: a failed answer must not use up one of the 20.
    await db.query("DELETE FROM chat_messages WHERE id = $1", [questionId]);
    throw chatUnavailable();
  }

  await db.query(
    "INSERT INTO chat_messages (run_id, suspect_id, role, text) VALUES ($1, $2, 'suspect', $3)",
    [run.id, suspect.id, reply],
  );
  res.json({ reply, messagesLeft: Math.max(0, MESSAGE_CAP - (asked + 1)) });
});

// GET /api/runs/:runId/chat/:suspectId: the conversation so far, to redraw the
// chat panel. Works on closed runs too, so a solved case can be read back.
router.get("/runs/:runId/chat/:suspectId", requireUser, async (req, res) => {
  const run = await findOwnRun(req.params.runId, req.user.id);
  const { suspect } = findChatSuspect(req.app.locals.cases, run.case_id, req.params.suspectId, 404);

  const [messages, asked] = await Promise.all([
    conversation(db, run.id, suspect.id),
    questionsAsked(db, req.user.id, run.case_id),
  ]);
  res.json({ messages, messagesLeft: Math.max(0, MESSAGE_CAP - asked) });
});

module.exports = { router, MESSAGE_CAP, MAX_QUESTION_LENGTH, QUESTIONS_PER_MINUTE };
