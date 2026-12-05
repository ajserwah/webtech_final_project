// Tests for the case loader: each broken package should fail with a clear
// message, and page paths, queries and findPage should match as documented
// at the top of cases.js. Packages are built in a temp folder per test.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { loadCases, pageFile, normaliseQuery, findPage } = require("./cases");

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
  assert.deepStrictEqual([...stub.pages.keys()], ["home", "post", "event-7", "session-1"]);
  assert.match(stub.pages.get("post"), /\{\{token:C2\}\}/);
  assert.match(stub.pages.get("event-7"), /Basket 2, event 7/);
  // Listed pages first (case.json order), then unlisted (secret.json order).
  assert.deepStrictEqual(stub.allPages.map((p) => p.id), ["home", "post", "event-7", "session-1"]);
  // Unlisted pages never reach the public part.
  assert.deepStrictEqual(stub.public.pages.map((p) => p.id), ["home", "post"]);
  assert.ok(!JSON.stringify(stub.public).includes("event"));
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

test("optional case-file fields are checked when present", () => {
  const edit = (fn) => (c) => c.edit("case.json", fn);
  assertRefused(edit((d) => { d.suspects[0].statement = " "; }), /suspects\[0\] needs a non-empty string "statement"/);
  assertRefused(edit((d) => { d.witnesses = {}; }), /"witnesses" must be an array/);
  assertRefused(edit((d) => { d.witnesses = [{ name: "Cleo", role: "Member" }]; }), /witnesses\[0\] needs a non-empty string "statement"/);
  assertRefused(edit((d) => { d.tools = "source"; }), /"tools" must be an array of strings/);
  assertRefused(edit((d) => { d.tools = ["source", ""]; }), /"tools" must be an array of strings/);
  assertRefused(edit((d) => { d.ama = { tutorial: [] }; }), /ama needs "tutorial"/);
  assertRefused(edit((d) => { d.ama = []; }), /"ama" must be an object/);
});

test("the optional case-file fields can be left out", () => {
  const root = brokenCopy(({ edit }) => edit("case.json", (d) => {
    for (const s of d.suspects) delete s.statement;
    delete d.witnesses;
    delete d.tools;
    delete d.ama;
  }));
  try {
    assert.ok(loadCases(root, { includeUnderscore: true }).get("_test"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("refuses secret-only keys in case.json", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => { c.culprit = "s-ben"; }), /case\.json contains secret-only key "culprit"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.story.clues = []; }), /case\.json\.story contains secret-only key "clues"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.requiredClues = ["C1"]; }), /secret-only key "requiredClues"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.lessonCard = { title: "t", parts: ["p"] }; }), /secret-only key "lessonCard"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.story.accusation = {}; }), /secret-only key "accusation"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.suspects[0].personas = {}; }), /case\.json\.suspects\[0\] contains secret-only key "personas"/);
});

// --- Suspect chat personas ---

test("the stub's personas load, and never reach the public part", () => {
  const stub = loadCases(CASES_DIR, { includeUnderscore: true }).get("_test");
  assert.deepStrictEqual(Object.keys(stub.secret.personas), ["s-ana", "s-ben"]);
  assert.match(stub.secret.personas["s-ben"].hiding, /post 482/);
  const pub = JSON.stringify(stub.public);
  assert.ok(!pub.includes("personas"));
  assert.ok(!pub.includes(stub.secret.personas["s-ben"].slip));
});

test("personas are optional, and may cover only some suspects", () => {
  const none = loadChanged(({ edit }) => edit("secret.json", (s) => { delete s.personas; }));
  assert.strictEqual(none.secret.personas, undefined);

  const some = loadChanged(({ edit }) => edit("secret.json", (s) => { delete s.personas["s-ana"]; }));
  assert.deepStrictEqual(Object.keys(some.secret.personas), ["s-ben"]);
});

test("refuses broken personas", () => {
  const personas = (fn) => ({ edit }) => edit("secret.json", (s) => { fn(s); });
  assertRefused(personas((s) => { s.personas = []; }), /secret\.json "personas" must be an object/);
  assertRefused(personas((s) => { s.personas = "Ben did it"; }), /secret\.json "personas" must be an object/);
  assertRefused(personas((s) => { s.personas["s-zed"] = s.personas["s-ben"]; }), /persona for unknown suspect "s-zed"/);
  assertRefused(personas((s) => { s.personas["s-ana"] = "nervous"; }), /personas "s-ana" must be an object/);
  for (const key of ["hiding", "slipTrigger", "slip"]) {
    const missing = new RegExp(`personas "s-ben" needs a non-empty string "${key}"`);
    assertRefused(personas((s) => { delete s.personas["s-ben"][key]; }), missing);
    assertRefused(personas((s) => { s.personas["s-ben"][key] = "  "; }), missing);
    assertRefused(personas((s) => { s.personas["s-ben"][key] = ["a line"]; }), missing);
  }
});

// --- Query-string pages, unlisted pages, per-suspect wrong lines ---

// Loads a changed copy of the stub and returns its entry (must not throw).
function loadChanged(change) {
  const root = brokenCopy(change);
  try {
    return loadCases(root, { includeUnderscore: true }).get("_test");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// Adds an unlisted page to secret.json and writes its file.
function addUnlisted(caseDir, edit, page) {
  edit("secret.json", (s) => { s.unlistedPages.push(page); });
  fs.writeFileSync(path.join(caseDir, "site", page.file), "<p>extra</p>");
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

test("a page with a query string needs a file", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => {
    c.pages.push({ id: "line", title: "Line", path: "/line?time=10:42" });
  }), /page "line" has a query in its path "\/line\?time=10:42", so it needs a "file"/);
  assertRefused(({ edit }) => edit("secret.json", (s) => {
    delete s.unlistedPages[0].file;
  }), /page "event-7" has a query in its path/);
});

test("refuses unsafe or malformed page files", () => {
  for (const file of ["../escape.html", "/abs.html", "a/../b.html", "event.htm", "a b.html", "a%20b.html", "a//b.html", "x.html.txt"]) {
    assertRefused(({ edit }) => edit("secret.json", (s) => { s.unlistedPages[0].file = file; }),
      new RegExp(`page "event-7" has an unsupported file "${escapeRegExp(file)}"`));
  }
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.unlistedPages[0].file = ""; }), /unlistedPages\[0\] needs a non-empty string "file"/);
});

test("refuses unsupported pathnames, with or without a query", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.unlistedPages[0].path = "event?basket=2"; }), /unsupported path "event\?basket=2"/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.unlistedPages[0].path = "/ev ent?basket=2"; }), /unsupported path/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.unlistedPages[0].path = "/event?a=1#top"; }), /unsupported path/);
});

test("refuses two pages with the same normalised path", () => {
  // Same params, other order.
  assertRefused(({ caseDir, edit }) => addUnlisted(caseDir, edit,
    { id: "again", title: "Again", path: "/event?event=7&basket=2", file: "again.html" }),
  /duplicate page path "\/event\?event=7&basket=2" \(same page as "event-7"\)/);
  // Percent-encoded.
  assertRefused(({ caseDir, edit }) => addUnlisted(caseDir, edit,
    { id: "again", title: "Again", path: "/event?basket=%32&event=7", file: "again.html" }),
  /duplicate page path/);
  // The same pathname per pageFile, no query.
  assertRefused(({ caseDir, edit }) => addUnlisted(caseDir, edit,
    { id: "again", title: "Again", path: "/index", file: "again.html" }),
  /duplicate page path "\/index" \(same page as "home"\)/);
  // An empty query is no query.
  assertRefused(({ caseDir, edit }) => addUnlisted(caseDir, edit,
    { id: "again", title: "Again", path: "/post/482?", file: "again.html" }),
  /duplicate page path "\/post\/482\?" \(same page as "post"\)/);
});

test("refuses two pages using the same file", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => {
    s.unlistedPages.push({ id: "other", title: "Other", path: "/other?x=1", file: "event-7.html" });
  }), /pages "event-7" and "other" both use site\/event-7\.html/);
  // A plain path whose default file is another page's chosen file.
  assertRefused(({ edit }) => edit("secret.json", (s) => {
    s.unlistedPages.push({ id: "plain", title: "Plain", path: "/event-7" });
  }), /pages "event-7" and "plain" both use site\/event-7\.html/);
});

test("refuses duplicate page ids across listed and unlisted pages", () => {
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.unlistedPages[0].id = "home"; }), /duplicate page id "home"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.pages[1].id = "home"; }), /duplicate page id "home"/);
});

test("refuses an unlisted page without its file", () => {
  assertRefused(({ caseDir }) => fs.rmSync(path.join(caseDir, "site", "event-7.html")),
    /page "event-7" \(\/event\?basket=2&event=7\) has no file site\/event-7\.html/);
});

test("refuses unlistedPages in case.json, or when it is not a list of pages", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => { c.unlistedPages = []; }), /case\.json contains secret-only key "unlistedPages"/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.unlistedPages = {}; }), /"unlistedPages" must be an array/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.unlistedPages = ["/x"]; }), /unlistedPages\[0\] must be an object/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { delete s.unlistedPages[0].title; }), /unlistedPages\[0\] needs a non-empty string "title"/);
});

test("startPage must be a listed page", () => {
  assertRefused(({ edit }) => edit("case.json", (c) => { c.startPage = "event-7"; }), /startPage "event-7" is not a page in case\.json/);
});

test("a clue may sit on an unlisted page", () => {
  const entry = loadChanged(({ edit, editPage }) => {
    edit("secret.json", (s) => { s.clues[1].page = "event-7"; });
    editPage("post/482.html", (h) => h.replace("{{token:C2}}", ""));
    editPage("event-7.html", (h) => h.replace("</body>", "<!-- {{token:C2}} --></body>"));
  });
  assert.strictEqual(entry.secret.clues[1].page, "event-7");
  assert.match(entry.pages.get("event-7"), /\{\{token:C2\}\}/);
});

test("slots on unlisted pages are checked", () => {
  assertRefused(({ editPage }) => editPage("event-7.html", (h) => h.replace("</body>", "{{token:C9}}</body>")), /page "event-7" has slot \{\{token:C9\}\} but no clue C9/);
  assertRefused(({ editPage }) => editPage("event-7.html", (h) => h.replace("{{decoy}}", "{{nope}}")), /page "event-7" has unknown slot "\{\{nope\}\}"/);
  assertRefused(({ editPage }) => editPage("event-7.html", (h) => h.replace("</body>", "{{token:C2}}</body>")), /clue C2 has more than one slot/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.clues[1].page = "event-7"; }), /clue C2 slot is on page "post" but secret\.json says page "event-7"/);
});

test("any page may choose its own file", () => {
  const entry = loadChanged(({ caseDir, edit }) => {
    fs.renameSync(path.join(caseDir, "site", "post", "482.html"), path.join(caseDir, "site", "post-482.html"));
    edit("case.json", (c) => { c.pages[1].file = "post-482.html"; });
  });
  assert.match(entry.pages.get("post"), /\{\{token:C2\}\}/);
  assert.strictEqual(findPage(entry, "/post/482", "").id, "post");
});

// The stub plus a third suspect, so the culprit (s-ben) has two others.
function withCarl(edit) {
  edit("case.json", (c) => { c.suspects.push({ id: "s-carl", name: "Carl", handle: "@carl", role: "Member" }); });
}

test("accusation.wrong may give a line per wrong suspect", () => {
  const entry = loadChanged(({ edit }) => {
    withCarl(edit);
    edit("secret.json", (s) => { s.accusation.wrong = { "s-ana": "Not Ana.", "s-carl": "Not Carl." }; });
  });
  assert.deepStrictEqual(entry.secret.accusation.wrong, { "s-ana": "Not Ana.", "s-carl": "Not Carl." });
});

test("refuses incomplete or wrong per-suspect lines", () => {
  const lines = (wrong) => ({ edit }) => {
    withCarl(edit);
    edit("secret.json", (s) => { s.accusation.wrong = wrong; });
  };
  assertRefused(lines({ "s-ana": "Not Ana." }), /accusation\.wrong has no line for suspect "s-carl"/);
  assertRefused(lines({ "s-ana": "Not Ana.", "s-carl": "Not Carl.", "s-ben": "Ben?" }), /accusation\.wrong has a line for the culprit "s-ben"/);
  assertRefused(lines({ "s-ana": "Not Ana.", "s-carl": "Not Carl.", "s-zed": "Who?" }), /accusation\.wrong has a line for unknown suspect "s-zed"/);
  assertRefused(lines({ "s-ana": "Not Ana.", "s-carl": " " }), /accusation\.wrong needs a non-empty line for "s-carl"/);
  assertRefused(lines({ "s-ana": "Not Ana.", "s-carl": 3 }), /accusation\.wrong needs a non-empty line for "s-carl"/);
  assertRefused(lines(["Not Ana."]), /accusation needs a non-empty string "wrong"/);
});

// --- findPage ---

const ROUTES = {
  public: { id: "x", pages: [{ id: "home", path: "/" }, { id: "line", path: "/line" }, { id: "post", path: "/post/482" }] },
  allPages: [
    { id: "home", path: "/" },
    { id: "line", path: "/line" },
    { id: "post", path: "/post/482" },
    { id: "forum", path: "/forum/" },
    { id: "line-1042", path: "/line?time=10:42", file: "line-1042.html" },
    { id: "event", path: "/event?basket=2&event=7", file: "event.html" },
    { id: "cards", path: "/cards?name=yaw", file: "cards.html" },
  ],
};
const found = (pathname, search) => findPage(ROUTES, pathname, search)?.id ?? null;

test("normaliseQuery sorts and decodes", () => {
  assert.strictEqual(normaliseQuery("b=2&a=1"), normaliseQuery("a=1&b=2"));
  assert.strictEqual(normaliseQuery("?time=10%3A42"), normaliseQuery("time=10:42"));
  assert.strictEqual(normaliseQuery("a=2&a=1"), normaliseQuery("a=1&a=2"));
  assert.strictEqual(normaliseQuery("q=a+b"), normaliseQuery("q=a%20b"));
  assert.strictEqual(normaliseQuery(""), "");
  assert.strictEqual(normaliseQuery("?"), "");
  assert.strictEqual(normaliseQuery(undefined), "");
});

test("findPage: exact match on path and query", () => {
  assert.strictEqual(found("/event", "basket=2&event=7"), "event");
  assert.strictEqual(found("/event", "?basket=2&event=7"), "event");
  assert.strictEqual(found("/cards", "name=yaw"), "cards");
  assert.strictEqual(found("/post/482", ""), "post");
  assert.strictEqual(found("/", ""), "home");
});

test("findPage: params in another order", () => {
  assert.strictEqual(found("/event", "event=7&basket=2"), "event");
});

test("findPage: an encoded colon, as a GET form sends it", () => {
  assert.strictEqual(found("/line", "time=10%3A42"), "line-1042");
  assert.strictEqual(found("/line", "time=10:42"), "line-1042");
});

test("findPage: falls back to the same path without a query", () => {
  assert.strictEqual(found("/line", "time=09:00"), "line");
  assert.strictEqual(found("/line", "time=10:42&extra=1"), "line");
  assert.strictEqual(found("/post/482", "ref=x"), "post");
  assert.strictEqual(found("/forum/index", "page=2"), "forum");
});

test("findPage: no fallback page means no page", () => {
  assert.strictEqual(found("/event", "basket=2&event=8"), null);
  assert.strictEqual(found("/event", ""), null);
  assert.strictEqual(found("/cards", "name=kofi"), null);
  assert.strictEqual(found("/nope", ""), null);
  assert.strictEqual(found("/../secret", ""), null);
  assert.strictEqual(found("post/482", ""), null);
});

test("findPage: an empty query is no query", () => {
  assert.strictEqual(found("/line", ""), "line");
  assert.strictEqual(found("/line", "?"), "line");
  assert.strictEqual(found("/line"), "line");
});

test("findPage: /forum/ and /forum/index agree", () => {
  assert.strictEqual(found("/forum/", ""), "forum");
  assert.strictEqual(found("/forum/index", ""), "forum");
});

test("findPage: an entry without allPages uses the listed pages", () => {
  const entry = { public: ROUTES.public };
  assert.strictEqual(findPage(entry, "/line", "time=10:42").id, "line");
  assert.strictEqual(findPage(entry, "/event", "basket=2&event=7"), null);
});

test("findPage on the stub finds the unlisted page", () => {
  const stub = loadCases(CASES_DIR, { includeUnderscore: true }).get("_test");
  assert.strictEqual(findPage(stub, "/event", "event=7&basket=2").id, "event-7");
  assert.strictEqual(findPage(stub, "/post/482", "ref=x").id, "post");
  assert.strictEqual(findPage(stub, "/event", "basket=2"), null);
});

// --- Cookies a page sets ---

test("the stub's cookies load, and never reach the public part", () => {
  const stub = loadCases(CASES_DIR, { includeUnderscore: true }).get("_test");
  assert.deepStrictEqual(stub.secret.cookies["session-1"].map((c) => c.name), ["ch_session", "ch_entry"]);
  assert.ok(!JSON.stringify(stub.public).includes("ch_session"));
});

test("a cookie slot counts as on its page", () => {
  // Move C2's slot from the post page into a cookie on the same page: fine.
  const root = brokenCopy(({ edit, editPage }) => {
    editPage("post/482.html", (h) => h.replace("{{token:C2}}", ""));
    edit("secret.json", (s) => { s.cookies.post = [{ name: "ch_ref", value: "{{token:C2}}" }]; });
  });
  try {
    const stub = loadCases(root, { includeUnderscore: true }).get("_test");
    assert.strictEqual(stub.secret.cookies.post[0].value, "{{token:C2}}");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  // On another page's cookie it is refused, like any slot on the wrong page.
  assertRefused(({ edit, editPage }) => {
    editPage("post/482.html", (h) => h.replace("{{token:C2}}", ""));
    edit("secret.json", (s) => { s.cookies["session-1"][0].value = "ben.{{token:C2}}"; });
  }, /clue C2 slot is on page "session-1" but secret\.json says page "post"/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.cookies["session-1"][1].value = "{{token:C2}}"; }), /clue C2 has more than one slot/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.cookies["session-1"][1].value = "{{nope}}"; }), /unknown slot "\{\{nope\}\}"/);
});

test("broken cookies are refused", () => {
  const cookie = (fn) => ({ edit }) => edit("secret.json", (s) => fn(s.cookies["session-1"][0], s));
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.cookies = []; }), /"cookies" must be an object/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.cookies.nope = [{ name: "a", value: "b" }]; }), /cookies "nope" is for an unknown page/);
  assertRefused(({ edit }) => edit("secret.json", (s) => { s.cookies["session-1"] = []; }), /cookies "session-1" must be a non-empty array/);
  assertRefused(cookie((c) => { c.name = "ch session"; }), /needs a "name" of letters/);
  assertRefused(cookie((c, s) => { c.name = s.cookies["session-1"][1].name; }), /sets "ch_entry" twice/);
  assertRefused(cookie((c) => { c.value = "ben;path=/"; }), /needs a "value" of letters/);
  assertRefused(cookie((c) => { delete c.value; }), /needs a "value"/);
  assertRefused(cookie((c) => { c.expires = "Friday 10:40 PM"; }), /"expires" must look like 2026-11-27T22:40:00Z/);
  assertRefused(cookie((c) => { c.expires = "2026-13-45T22:40:00Z"; }), /"expires" must look like/);
  assertRefused(cookie((c) => { c.path = "studio"; }), /"path" must start with "\/"/);
  assertRefused(({ edit }) => edit("case.json", (c) => { c.cookies = {}; }), /case\.json contains secret-only key "cookies"/);
});
