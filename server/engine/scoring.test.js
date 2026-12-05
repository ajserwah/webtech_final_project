// Tests for the score rule in scoring.js, one part at a time.
const test = require("node:test");
const assert = require("node:assert");
const {
  hintCost,
  targetMinutesFor,
  runTargetMinutes,
  countExtraClues,
  timeBonus,
  scoreRun,
} = require("./scoring");

const ZERO = { base: 100, hints: 0, wrongAccusations: 0, extraClues: 0, timeBonus: 0 };

test("a clean run is 100 with an all-zero breakdown", () => {
  assert.deepStrictEqual(scoreRun({}), { score: 100, scoreBreakdown: ZERO });
});

test("hint costs: level 1 free, level 2 costs 5, level 3 and up cost 10", () => {
  assert.strictEqual(hintCost(1), 0);
  assert.strictEqual(hintCost(2), 5);
  assert.strictEqual(hintCost(3), 10);
  assert.strictEqual(hintCost(7), 10);
  const { score, scoreBreakdown } = scoreRun({ hintLevels: [1, 2, 3, 1] });
  assert.strictEqual(scoreBreakdown.hints, -15);
  assert.strictEqual(score, 85);
});

test("10 off per earlier wrong accusation", () => {
  const { score, scoreBreakdown } = scoreRun({ hintLevels: [1, 2], wrongAccusations: 2 });
  assert.deepStrictEqual(scoreBreakdown, { ...ZERO, hints: -5, wrongAccusations: -20 });
  assert.strictEqual(score, 75);
});

test("noProof attempts are free: only wrong ones are counted and passed in", () => {
  // The route counts only result = 'wrong'; noProof never reaches scoreRun.
  assert.strictEqual(scoreRun({ wrongAccusations: 0 }).score, 100);
});

test("+5 per found clue the case doesn't require, pinned or not", () => {
  assert.strictEqual(countExtraClues(["C1", "C2", "C6"], ["C1", "C2"]), 1);
  assert.strictEqual(countExtraClues(["C4", "C5"], ["C4", "C5"]), 0);
  assert.strictEqual(countExtraClues(["C1", "C3", "C3", "C6"], ["C1"]), 2); // duplicates count once
  assert.strictEqual(countExtraClues([], ["C1"]), 0);
  const { score, scoreBreakdown } = scoreRun({ extraClues: 2 });
  assert.strictEqual(scoreBreakdown.extraClues, 10);
  assert.strictEqual(score, 110); // can go above 100
});

test("target minutes come from the case label, unknown is 20", () => {
  assert.strictEqual(targetMinutesFor("Easy"), 15);
  assert.strictEqual(targetMinutesFor("Medium"), 20);
  assert.strictEqual(targetMinutesFor("Hard"), 30);
  assert.strictEqual(targetMinutesFor("Test"), 20);
  assert.strictEqual(targetMinutesFor(undefined), 20);
});

test("only timed runs have a target", () => {
  assert.strictEqual(runTargetMinutes("timed", "Easy"), 15);
  assert.strictEqual(runTargetMinutes("timed", "Hard"), 30);
  assert.strictEqual(runTargetMinutes("story", "Easy"), null);
  assert.strictEqual(runTargetMinutes("hard", "Easy"), null);
});

test("time bonus: 1 point per FULL minute left under the target", () => {
  assert.strictEqual(timeBonus(15, 9 * 60 + 30), 5); // 5m30s left
  assert.strictEqual(timeBonus(15, 9 * 60), 6); // exactly 6m left
  assert.strictEqual(timeBonus(15, 14 * 60 + 59.9), 0); // under a minute left
  assert.strictEqual(timeBonus(20, 0), 20);
  assert.strictEqual(timeBonus(30, 12 * 60 + 0.5), 17); // 17m59.5s left
});

test("time bonus: over or at the target gives 0, never negative", () => {
  assert.strictEqual(timeBonus(15, 15 * 60), 0);
  assert.strictEqual(timeBonus(15, 40 * 60), 0);
  const { score, scoreBreakdown } = scoreRun({ targetMinutes: 15, elapsedSeconds: 3600 });
  assert.deepStrictEqual(scoreBreakdown, ZERO);
  assert.strictEqual(score, 100);
});

test("time bonus: untimed runs (no target) get 0", () => {
  assert.strictEqual(timeBonus(null, 60), 0);
  assert.strictEqual(scoreRun({ targetMinutes: null, elapsedSeconds: 60 }).scoreBreakdown.timeBonus, 0);
});

test("a timed run under target adds the bonus to the breakdown", () => {
  const { score, scoreBreakdown } = scoreRun({
    hintLevels: [2],
    wrongAccusations: 1,
    extraClues: 1,
    targetMinutes: 15,
    elapsedSeconds: 9 * 60 + 30,
  });
  assert.deepStrictEqual(scoreBreakdown, { base: 100, hints: -5, wrongAccusations: -10, extraClues: 5, timeBonus: 5 });
  assert.strictEqual(score, 95);
});

test("never below 0, but the breakdown still adds up to the raw total", () => {
  const { score, scoreBreakdown } = scoreRun({ hintLevels: [3, 3, 3], wrongAccusations: 8 });
  assert.strictEqual(score, 0);
  const total = Object.values(scoreBreakdown).reduce((sum, part) => sum + part, 0);
  assert.strictEqual(total, -10);
});

test("the breakdown parts have the agreed signs and no -0", () => {
  const { scoreBreakdown } = scoreRun({});
  for (const value of Object.values(scoreBreakdown)) assert.ok(!Object.is(value, -0));
  const parts = scoreRun({ hintLevels: [3], wrongAccusations: 1, extraClues: 1, targetMinutes: 20, elapsedSeconds: 60 }).scoreBreakdown;
  assert.strictEqual(parts.base, 100);
  assert.ok(parts.hints <= 0 && parts.wrongAccusations <= 0);
  assert.ok(parts.extraClues >= 0 && parts.timeBonus >= 0);
});
