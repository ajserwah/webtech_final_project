// The AI behind suspect chat. Every provider has one method:
//
//   const text = await provider.reply({ system, messages, signal });
//
// system is the suspect's prompt, messages the conversation ending with the
// player's question ({ role: "user" | "assistant", content }), and signal an
// AbortSignal for the timeout. It returns the reply text or throws; the chat
// route turns any failure into a 503 chatUnavailable and counts nothing.
//
// AI_PROVIDER in .env picks one:
//   (unset)  no chat: every question gets chatUnavailable
//   fake     a canned in-character answer, for development and tests
//   claude   Claude answers (claude.js); needs AI_API_KEY, and AI_MODEL
//            picks the model (default Claude Sonnet 5.5)
//
// AI_DAILY_LIMIT caps how many AI calls the whole server makes per day (UTC),
// so a bug or a crowd of new accounts can't run up the bill. Default 300.

const DEFAULT_DAILY_LIMIT = 300;

// Says something in character without an AI. Varies with the conversation so
// the chat looks alive while the frontend is built.
function createFakeProvider() {
  const lines = [
    "I already told you everything in my statement. What more do you want?",
    "Why are you asking me that? Ask the others.",
    "I don't remember every little detail. It was just a normal evening.",
    "You're wasting your time with me, detective.",
  ];
  return {
    name: "fake",
    async reply({ messages }) {
      const asked = messages.filter((m) => m.role === "user").length;
      // First question gets the first line, then round and round.
      return lines[(asked - 1) % lines.length];
    },
  };
}

class DailyLimitReached extends Error {
  constructor() {
    super("The server's daily limit on AI calls is reached.");
    this.name = "DailyLimitReached";
  }
}

// Wraps a provider so it refuses once `limit` calls have been made today.
// Only calls that reach the provider count, failed ones included: they still
// cost. One process only, like the rate limiter.
function withDailyLimit(provider, limit, now = Date.now) {
  let day = null;
  let used = 0;
  return {
    name: provider.name,
    async reply(request) {
      // "YYYY-MM-DD" in UTC. A new day resets the count. The count is in memory,
      // so a restart also resets it.
      const today = new Date(now()).toISOString().slice(0, 10);
      if (today !== day) {
        day = today;
        used = 0;
      }
      if (used >= limit) throw new DailyLimitReached();
      used += 1;
      return provider.reply(request);
    },
    get usedToday() { return used; },
  };
}

// Reads AI_PROVIDER and AI_DAILY_LIMIT. Returns null when chat is off, and
// throws on a setting it doesn't understand, so a typo stops the server
// instead of quietly turning chat off.
function createChatProvider(env = process.env) {
  const name = (env.AI_PROVIDER ?? "").trim();
  if (name === "") return null;

  const limitSetting = (env.AI_DAILY_LIMIT ?? "").trim();
  const limit = limitSetting === "" ? DEFAULT_DAILY_LIMIT : Number(limitSetting);
  if (!Number.isInteger(limit) || limit < 0) {
    throw new Error(`AI_DAILY_LIMIT must be a whole number, not "${limitSetting}"`);
  }

  // Fake answers cost nothing, but share the limit so tests and development
  // behave like the real thing.
  if (name === "fake") return withDailyLimit(createFakeProvider(), limit);
  if (name === "claude") {
    // Loaded only when chosen, so "fake" and "off" never touch the SDK.
    const { createClaudeProvider } = require("./claude");
    const model = (env.AI_MODEL ?? "").trim() || undefined;
    const apiKey = (env.AI_API_KEY ?? "").trim();
    return withDailyLimit(createClaudeProvider({ apiKey, model }), limit);
  }
  throw new Error(`AI_PROVIDER "${name}" isn't supported. Use "claude" or "fake", or leave it empty to turn chat off.`);
}

module.exports = { createChatProvider, createFakeProvider, withDailyLimit, DailyLimitReached, DEFAULT_DAILY_LIMIT };
