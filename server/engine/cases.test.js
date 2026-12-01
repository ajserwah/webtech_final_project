const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { loadCases, pageFile } = require("./cases");

const CASES_DIR = path.join(__dirname, "..", "..", "cases");
const STUB = path.join(CASES_DIR, "_test");

// Copies the stub into a fresh temp dir, applies a change, returns the dir.
function brokenCopy(change) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cases-"));
  const caseDir = path.join(root, "_test");
  fs.cpSync(STUB, caseDir, { recursive: true });
  const json = (name) => path.join(caseDir, name);
  const edit = (name, fn) => {
    const data = JSON.parse(fs.readFileSync(json(name), "utf8"));
    fn(data);
    fs.writeFileSync(json(name), JSON.stringify(data));
  };
  const editPage = (rel, fn) => {
    const file = path.join(caseDir, "site", rel);
    fs.writeFileSync(file, fn(fs.readFileSync(file, "utf8")));
  };
  change({ caseDir, edit, editPage });
  return root;
}

function assertRefused(change, pattern) {
  const root = brokenCopy(change);
  try {
    assert.throws(
      () => loadCases(root, { includeUnderscore: true }),
      (err) => {
        assert.match(err.message, /^case "_test": /);
        assert.match(err.message, pattern);
        return true;
      },
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("valid stub loads", () => {
  const cases = loadCases(CASES_DIR, { includeUnderscore: true });
  const stub = cases.get("_test");
  assert.ok(stub);
  assert.strictEqual(stub.public.title, "The test case.");
  assert.strictEqual(stub.secret.culprit, "s-ben");
  assert.deepStrictEqual([...stub.pages.keys()], ["home", "post"]);
  assert.match(stub.pages.get("post"), /\{\{token:C2\}\}/);
});

test("underscore folders are skipped by default", () => {
  const cases = loadCases(CASES_DIR);
  assert.strictEqual(cases.has("_test"), false);
});

test("missing or empty dir gives zero cases", () => {
  assert.strictEqual(loadCases(path.join(os.tmpdir(), "no-such-cases-dir")).size, 0);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "cases-"));
  assert.strictEqual(loadCases(empty).size, 0);
  fs.rmSync(empty, { recursive: true, force: true });
});

test("page path maps to a file under site/", () => {
  assert.strictEqual(pageFile("/"), "index.html");
  assert.strictEqual(pageFile("/post/482"), "post/482.html");
  assert.strictEqual(pageFile("/forum/"), "forum/index.html");
  assert.strictEqual(pageFile("/../secret"), null);
  assert.strictEqual(pageFile("post"), null);
});

test("refuses missing secret.json", () => {
  assertRefused(({ caseDir }) => fs.rmSync(path.join(caseDir, "secret.json")), /missing secret\.json/);
});

test("refuses invalid JSON", () => {
  assertRefused(({ caseDir }) => fs.writeFileSync(path.join(caseDir, "case.json"), "{"), /case\.json is not valid JSON/);
});

test("refuses missing required field", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => delete c.title), /"title"/);
  assertRefused(({ edit }) => edit("case.json", (c) => delete c.story.amaIntro), /story needs .*"amaIntro"/);
});

test("refuses id that does not match folder", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => { c.id = "other"; }), /does not match the folder/);
});

test("refuses unknown theme", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => { c.theme = "noon"; }), /theme "noon"/);
});

test("refuses duplicate suspect ids", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => { c.suspects[1].id = "s-ana"; }), /duplicate suspect id "s-ana"/);
});

test("refuses page without a file", () => {
  assertRefused(({ caseDir }) => fs.rmSync(path.join(caseDir, "site", "post", "482.html")), /page "post" \(\/post\/482\) has no file site\/post\/482\.html/);
});

test("refuses unknown startPage", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => { c.startPage = "nope"; }), /startPage "nope"/);
});

test("refuses culprit that is not a suspect", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.culprit = "s-zed"; }), /culprit "s-zed" is not a suspect/);
});

test("refuses required clue that does not exist", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.requiredClues.push("C9"); }), /required clue "C9"/);
});

test("refuses missing or incomplete accusation lines", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => { delete s.accusation; }), /secret\.json needs an "accusation" object/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { delete s.accusation.noProof; }), /secret\.json accusation needs a non-empty string "noProof"/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.accusation.wrong = " "; }), /accusation needs a non-empty string "wrong"/);
});

test("refuses missing or broken lesson card", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => { delete s.lessonCard; }), /secret\.json needs a "lessonCard" object/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { delete s.lessonCard.title; }), /lessonCard needs a non-empty string "title"/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.lessonCard.parts = []; }), /lessonCard needs "parts"/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.lessonCard.parts = ["ok", 3]; }), /lessonCard needs "parts"/);
});

test("refuses unsupported clue location", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.clues[0].location = "dns"; }), /clue C1 has unsupported location "dns"/);
});

test("refuses clue on unknown page", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.clues[0].page = "nope"; }), /clue C1 is on unknown page "nope"/);
});

test("refuses slot for a clue not in secret.json", () => {
  assertRefused(({ editPage }) => editPage("index.html", (h) => h.replace("</body>", "{{token:C7}}</body>")), /slot \{\{token:C7\}\} but no clue C7/);
});

test("refuses clue with no slot", () => {
  assertRefused(({ editPage }) => editPage("index.html", (h) => h.replace("{{token:C1}}", "")), /clue C1 has no \{\{token:C1\}\} slot/);
});

test("refuses clue with two slots", () => {
  assertRefused(({ editPage }) => editPage("index.html", (h) => h.replace("</body>", "{{token:C1}}</body>")), /clue C1 has more than one slot/);
});

test("refuses slot on a different page than the clue", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.clues[0].page = "post"; }), /clue C1 slot is on page "home" but secret\.json says page "post"/);
});

test("refuses unknown slot", () => {
  assertRefused(({ editPage }) => editPage("index.html", (h) => h.replace("{{decoy}}", "{{decoys}}")), /unknown slot "\{\{decoys\}\}"/);
});

test("refuses clueCount mismatch", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => { c.clueCount = 3; }), /clueCount is 3 but secret\.json has 2 clues/);
});

test("refuses secret-only keys in case.json", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => { c.culprit = "s-ben"; }), /case\.json contains secret-only key "culprit"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.story.clues = []; }), /case\.json\.story contains secret-only key "clues"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.requiredClues = ["C1"]; }), /secret-only key "requiredClues"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.lessonCard = { title: "t", parts: ["p"] }; }), /secret-only key "lessonCard"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.story.accusation = {}; }), /secret-only key "accusation"/);
});
