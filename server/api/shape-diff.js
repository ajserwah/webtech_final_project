// Compares the shape of a real API response with its fixture (not a test file itself).
//
//   shapeDiff(actual, expected, options) -> [] when the shapes match,
//   otherwise one readable line per difference, e.g.
//   'player: response is missing key "email"'.
//
// The rules:
// - Objects must have exactly the same keys, at every level.
// - Values are not compared, but their types are: string, number, boolean,
//   null, object or array.
// - Arrays: every item in the response is compared with the fixture's FIRST
//   item, which is the example of what an item looks like.
// - Empty arrays: when only one side is empty there is no item to compare,
//   so that is reported as a difference (if both are empty they match).
//
// Options, for the places where a fixture can't show every case:
// - nullable:    { path: type } for values that may be null or that one type,
//                e.g. { score: "number" } (null until the run is closed). The
//                type is named because a fixture holding null can't show it.
// - emptyArrays: paths where an empty array on one side is fine,
//                e.g. "contentNotes" (a case may have none).
//
// Paths are keys joined with ".", and "[]" stands for "any item of the array":
// "player.email", "cases[].title", "clues[].foundAt". The top level is "".
// Used by contract.test.js to check that every real response still matches
// the example in fixtures/, which the frontend's ?fake mode serves. If they
// drift, pages work with fake data but break against the real server.

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function child(path, key) {
  return path ? `${path}.${key}` : key;
}

function label(path) {
  return path || "(top level)";
}

function shapeDiff(actual, expected, options = {}) {
  const nullable = options.nullable ?? {};
  const emptyArrays = new Set(options.emptyArrays ?? []);
  const diffs = [];

  // Walks both values together; a is the real response, e the fixture.
  function compare(a, e, path) {
    const ta = typeOf(a);
    const te = typeOf(e);

    if (Object.hasOwn(nullable, path)) {
      const allowed = ["null", nullable[path]];
      for (const [side, type] of [["fixture", te], ["response", ta]]) {
        if (!allowed.includes(type)) {
          diffs.push(`${label(path)}: expected null or ${nullable[path]}, ${side} has ${type}`);
        }
      }
      if (ta !== te) return; // one side is null: nothing more to compare
    } else if (ta !== te) {
      diffs.push(`${label(path)}: fixture has ${te}, response has ${ta}`);
      return;
    }

    if (ta === "array") {
      if (a.length === 0 || e.length === 0) {
        const bothEmpty = a.length === 0 && e.length === 0;
        if (!bothEmpty && !emptyArrays.has(path)) {
          diffs.push(
            `${label(path)}: can't compare items, fixture has ${e.length}, response has ${a.length}`,
          );
        }
        return;
      }
      for (const item of a) compare(item, e[0], `${path}[]`);
      return;
    }

    if (ta === "object") {
    // Missing keys first, then extra keys, then recurse into the shared ones.
      for (const key of Object.keys(e)) {
        if (!Object.hasOwn(a, key)) diffs.push(`${label(path)}: response is missing key "${key}"`);
      }
      for (const key of Object.keys(a)) {
        if (!Object.hasOwn(e, key)) diffs.push(`${label(path)}: response has extra key "${key}"`);
      }
      for (const key of Object.keys(e)) {
        if (Object.hasOwn(a, key)) compare(a[key], e[key], child(path, key));
      }
    }
  }

  compare(actual, expected, "");
  // Several array items can hit the same difference; report it once.
  return [...new Set(diffs)];
}

module.exports = { shapeDiff, typeOf };
