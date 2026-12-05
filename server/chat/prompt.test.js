// Tests for the suspect prompt (only that suspect's own details go in), the
// message history, and cleaning up replies.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { loadCases } = require("../engine/cases");
const { buildSystemPrompt, buildMessages, cleanReply, HISTORY_LIMIT, REPLY_LIMIT } = require("./prompt");

const CASES = loadCases(path.join(__dirname, "..", "..", "cases"), { includeUnderscore: true });

// Every string in a value, however deep.
function strings(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

test("every case has suspects with personas to test", () => {
  const withPersonas = [...CASES.values()].filter((pkg) => Object.keys(pkg.secret.personas ?? {}).length > 0);
  assert.ok(withPersonas.length >= 2);
});

for (const [caseId, pkg] of CASES) {
  for (const suspect of pkg.public.suspects) {
    const persona = pkg.secret.personas?.[suspect.id];
    if (!persona) continue;

    test(`${caseId}/${suspect.id}: the prompt holds this suspect's details and persona`, () => {
      const prompt = buildSystemPrompt(pkg.public, suspect, persona);
      for (const text of [suspect.name, suspect.handle, suspect.role, suspect.statement, persona.hiding, persona.slipTrigger, persona.slip]) {
        assert.ok(prompt.includes(text), `missing: ${text}`);
      }
    });

    test(`${caseId}/${suspect.id}: the prompt holds no other secret`, () => {
      const prompt = buildSystemPrompt(pkg.public, suspect, persona);
      // Everything in secret.json except this suspect's own persona: other
      // personas, clues (text, hints, reactions), accusation lines, the lesson card.
      const { personas = {}, ...rest } = pkg.secret;
      const others = Object.entries(personas).filter(([id]) => id !== suspect.id).map(([, p]) => p);
      const secrets = strings([rest, others]).filter((text) => text.length >= 12);
      for (const text of secrets) {
        assert.ok(!prompt.includes(text), `${suspect.id}'s prompt contains a secret: ${text}`);
      }
      if (suspect.id !== pkg.secret.culprit) {
        assert.ok(!prompt.includes(pkg.secret.culprit), "an innocent suspect's prompt names the culprit's id");
      }
    });
  }
}

test("messages: roles map to the AI's, oldest first, ending with the question", () => {
  const history = [
    { role: "player", text: "Where were you?" },
    { role: "suspect", text: "At home." },
  ];
  assert.deepStrictEqual(buildMessages(history, "Who saw you?"), [
    { role: "user", content: "Where were you?" },
    { role: "assistant", content: "At home." },
    { role: "user", content: "Who saw you?" },
  ]);
  assert.deepStrictEqual(buildMessages([], "Hello?"), [{ role: "user", content: "Hello?" }]);
});

test("messages: only the recent history goes back, and it starts with the player", () => {
  const history = [];
  for (let i = 0; i < 15; i++) {
    history.push({ role: "player", text: `Q${i}` }, { role: "suspect", text: `A${i}` });
  }
  const messages = buildMessages(history, "Last question");
  assert.ok(messages.length <= HISTORY_LIMIT + 1);
  assert.strictEqual(messages[0].role, "user");
  assert.strictEqual(messages.at(-1).content, "Last question");
  assert.strictEqual(messages.at(-2).content, "A14");

  // A history cut so it would start on a reply drops that reply.
  const odd = [{ role: "suspect", text: "Orphan reply" }, { role: "player", text: "Q" }, { role: "suspect", text: "A" }];
  assert.strictEqual(buildMessages(odd, "Next")[0].content, "Q");
});

test("replies: trimmed, unwrapped from quotes, and kept short", () => {
  assert.strictEqual(cleanReply("  I was at home.  "), "I was at home.");
  assert.strictEqual(cleanReply('"I was at home."'), "I was at home.");
  assert.strictEqual(cleanReply("Line one.\n\n\n\nLine two."), "Line one.\n\nLine two.");
  assert.strictEqual(cleanReply(""), "");
  assert.strictEqual(cleanReply(null), "");

  // Leaked markup throws the whole reply away; ordinary text with < stays.
  const leaked = '<invoke name="x">\n</invoke>\n```\n\nSorry, that came out garbled. Here is my reply as Selina:\n\nI deleted that app ages ago.';
  assert.strictEqual(cleanReply(leaked), "");
  assert.strictEqual(cleanReply("Fine. </thinking> I was home."), "");
  assert.strictEqual(cleanReply("```I was home```"), "");
  assert.strictEqual(cleanReply("Caitlin <3 that place, ask her."), "Caitlin <3 that place, ask her.");
  assert.strictEqual(cleanReply("Less than 5 < 10 minutes, I swear."), "Less than 5 < 10 minutes, I swear.");

  const long = "This is one sentence that goes on. ".repeat(40);
  const cut = cleanReply(long);
  assert.ok(cut.length <= REPLY_LIMIT);
  assert.ok(cut.endsWith("."), "a long reply is cut at the end of a sentence");
});
