// Tests for picking a chat provider from AI_PROVIDER and the daily AI limit.
const test = require("node:test");
const assert = require("node:assert");
const { createChatProvider, createFakeProvider, withDailyLimit, DailyLimitReached, DEFAULT_DAILY_LIMIT } = require("./provider");

test("no AI_PROVIDER means chat is off", () => {
  assert.strictEqual(createChatProvider({}), null);
  assert.strictEqual(createChatProvider({ AI_PROVIDER: "  " }), null);
});

test("AI_PROVIDER=fake answers in character, varying with the conversation", async () => {
  const provider = createChatProvider({ AI_PROVIDER: "fake" });
  assert.strictEqual(provider.name, "fake");
  const first = await provider.reply({ system: "s", messages: [{ role: "user", content: "Hi" }] });
  const second = await provider.reply({
    system: "s",
    messages: [{ role: "user", content: "Hi" }, { role: "assistant", content: first }, { role: "user", content: "And?" }],
  });
  assert.strictEqual(typeof first, "string");
  assert.notStrictEqual(first, second);
});

test("settings it doesn't understand stop the server", () => {
  assert.throws(() => createChatProvider({ AI_PROVIDER: "gpt" }), /AI_PROVIDER "gpt" isn't supported/);
  assert.throws(() => createChatProvider({ AI_PROVIDER: "fake", AI_DAILY_LIMIT: "lots" }), /AI_DAILY_LIMIT must be a whole number/);
  assert.throws(() => createChatProvider({ AI_PROVIDER: "fake", AI_DAILY_LIMIT: "-1" }), /AI_DAILY_LIMIT/);
});

test("the daily limit refuses once it's used up, and resets the next day (UTC)", async () => {
  let clock = Date.parse("2026-12-04T10:00:00Z");
  const provider = withDailyLimit(createFakeProvider(), 2, () => clock);
  const ask = () => provider.reply({ system: "s", messages: [{ role: "user", content: "Hi" }] });

  await ask();
  await ask();
  await assert.rejects(ask, DailyLimitReached);
  assert.strictEqual(provider.usedToday, 2);

  clock = Date.parse("2026-12-05T00:00:01Z");
  await ask();
  assert.strictEqual(provider.usedToday, 1);
});

test("calls that fail still count against the daily limit", async () => {
  const failing = { name: "down", reply: async () => { throw new Error("provider down"); } };
  const provider = withDailyLimit(failing, 1);
  await assert.rejects(provider.reply({}), /provider down/);
  await assert.rejects(provider.reply({}), DailyLimitReached);
});

test("the default daily limit applies when AI_DAILY_LIMIT is empty", async () => {
  const provider = createChatProvider({ AI_PROVIDER: "fake", AI_DAILY_LIMIT: "" });
  await provider.reply({ system: "s", messages: [{ role: "user", content: "Hi" }] });
  assert.strictEqual(provider.usedToday, 1);
  assert.ok(DEFAULT_DAILY_LIMIT > 0);
});
