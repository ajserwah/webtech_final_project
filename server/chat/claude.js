// Suspect chat answered by Claude (Anthropic's API). Chosen with
// AI_PROVIDER=claude; the key is AI_API_KEY and stays on the server.
//
// Claude Sonnet 5.5 is the default: in testing it made every suspect slip on
// the right question and stayed in character, at half Opus's price. Haiku
// missed most slips and made up facts. AI_MODEL overrides it.
//
// Same method as every provider (see provider.js):
//   const text = await provider.reply({ system, messages, signal });
const Anthropic = require("@anthropic-ai/sdk");

const DEFAULT_MODEL = "claude-sonnet-5-5";

// Replies are one to three sentences. This leaves room for the model's
// (low-effort) thinking, which counts toward the same limit.
const MAX_TOKENS = 2000;

// What a suspect says when Claude declines to answer a question at all (a
// safety refusal, after the server-side fallback has also declined). In
// character, so the game keeps going; asking the same thing again would be
// refused again, so it isn't treated as a failure.
const REFUSAL_LINE = "I'm not talking about that. Ask me something about the case.";

// client is for tests: anything with beta.messages.create(body, options).
function createClaudeProvider({ apiKey, model = DEFAULT_MODEL, client } = {}) {
  if (!client && !apiKey) throw new Error("AI_PROVIDER=claude needs AI_API_KEY in .env");
  // One retry for a passing network error. More would run past the chat route's
  // 20 second timeout anyway.
  const anthropic = client ?? new Anthropic({ apiKey, maxRetries: 1 });

  // The provider object chat.js calls; name shows in the server log.
  return {
    name: `claude (${model})`,
    async reply({ system, messages, signal }) {
      const response = await anthropic.beta.messages.create(
        {
          model,
          max_tokens: MAX_TOKENS,
          // Chat doesn't need deep thinking; low effort is faster and cheaper.
          output_config: { effort: "low" },
          // If this model declines, the API retries on another model in the
          // same call (Claude API only).
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system,
          messages,
        },
        { signal },
      );

      if (response.stop_reason === "refusal") {
        console.warn(`Suspect chat: Claude declined (${response.stop_details?.category ?? "no category"})`);
        return REFUSAL_LINE;
      }
      // The reply is the text blocks; thinking blocks are left out.
      return response.content.filter((block) => block.type === "text").map((block) => block.text).join("");
    },
  };
}

module.exports = { createClaudeProvider, DEFAULT_MODEL, REFUSAL_LINE };
