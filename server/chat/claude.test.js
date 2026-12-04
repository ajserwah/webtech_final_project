// The Claude provider, with a stand-in client: npm test never calls the real API.
const test = require("node:test");
const assert = require("node:assert");
const { createClaudeProvider, DEFAULT_MODEL, REFUSAL_LINE } = require("./claude");
const { createChatProvider } = require("./provider");

// Records each request and answers with the given response.
function fakeClient(response) {
  const calls = [];
  return {
    calls,
    beta: {
      messages: {
        async create(body, options) {
          calls.push({ body, options });
          if (response instanceof Error) throw response;
          return response;
        },
      },
    },
  };
}

const ANSWER = {
  stop_reason: "end_turn",
  content: [
    { type: "thinking", thinking: "" },
    { type: "text", text: "I was in the library. " },
    { type: "text", text: "Ask the librarian." },
  ],
};
const REQUEST = {
  system: "You are Selina…",
  messages: [{ role: "user", content: "Where were you?" }],
};

test("asks Claude Sonnet 5.5 at low effort, with the refusal fallback, and passes the signal", async () => {
  const client = fakeClient(ANSWER);
  const provider = createClaudeProvider({ client });
  const signal = new AbortController().signal;
  await provider.reply({ ...REQUEST, signal });

  const { body, options } = client.calls[0];
  assert.strictEqual(DEFAULT_MODEL, "claude-sonnet-5-5");
  assert.strictEqual(body.model, "claude-sonnet-5-5");
  assert.deepStrictEqual(body.output_config, { effort: "low" });
  assert.deepStrictEqual(body.betas, ["server-side-fallback-2026-07-01"]);
  assert.strictEqual(body.fallbacks, "default");
  assert.strictEqual(body.system, REQUEST.system);
  assert.deepStrictEqual(body.messages, REQUEST.messages);
  assert.ok(body.max_tokens >= 1000, "room for the reply and low-effort thinking");
  assert.strictEqual(options.signal, signal);
  assert.match(provider.name, /claude-sonnet-5-5/);
});

test("the reply is the text blocks joined, without the thinking", async () => {
  const provider = createClaudeProvider({ client: fakeClient(ANSWER) });
  assert.strictEqual(await provider.reply(REQUEST), "I was in the library. Ask the librarian.");
});

test("a refusal becomes an in-character line, not an error", async () => {
  const provider = createClaudeProvider({
    client: fakeClient({ stop_reason: "refusal", stop_details: { category: "cyber" }, content: [] }),
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.strictEqual(await provider.reply(REQUEST), REFUSAL_LINE);
  } finally {
    console.warn = warn;
  }
});

test("API errors reach the route, which answers chatUnavailable", async () => {
  const provider = createClaudeProvider({ client: fakeClient(new Error("529 overloaded")) });
  await assert.rejects(provider.reply(REQUEST), /overloaded/);
});

test("AI_PROVIDER=claude needs a key, and AI_MODEL picks the model", () => {
  assert.throws(() => createChatProvider({ AI_PROVIDER: "claude" }), /needs AI_API_KEY/);
  assert.throws(() => createChatProvider({ AI_PROVIDER: "claude", AI_API_KEY: "  " }), /needs AI_API_KEY/);

  // Creating the client makes no network call; only reply() would.
  const sonnet = createChatProvider({ AI_PROVIDER: "claude", AI_API_KEY: "sk-ant-test" });
  assert.strictEqual(sonnet.name, "claude (claude-sonnet-5-5)");
  const opus = createChatProvider({ AI_PROVIDER: "claude", AI_API_KEY: "sk-ant-test", AI_MODEL: "claude-opus-5-5" });
  assert.strictEqual(opus.name, "claude (claude-opus-5-5)");
});
