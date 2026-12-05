// Scoring: the one place the score rule lives. The server decides every
// score; the client never sends one.
//
// The rule, when the right accusation closes a run:
// 1. Start at 100.
// 2. Take off each hint used: level 1 is free, level 2 costs 5, level 3 and
//    up cost 10.
// 3. Take off 10 for each earlier wrong accusation. noProof attempts (right
//    suspect, proof not pinned yet) cost nothing.
// 4. Add 5 for each clue found that the case doesn't require (a bonus clue,
//    like C6 in Case 3), pinned or not.
// 5. Timed runs only: the server times the run from started_at to closed_at
//    (both from the database clock). The target comes from the case label:
//    Easy 15, Medium 20, Hard 30 minutes (anything else 20). Add 1 point per
//    full minute left under the target. Going over adds nothing and never
//    blocks the case. Story and hard runs get no time bonus.
// 6. Never below 0.

// The numbers from the rule above. The frontend shows the saved breakdown and
// never works a score out itself; it only copies TARGET_MINUTES to word the
// timed-mode description (web/js/pieces/start-case.js), so keep that in step.
const START_SCORE = 100;
const WRONG_ACCUSATION_PENALTY = 10;
const EXTRA_CLUE_BONUS = 5;
const TARGET_MINUTES = { Easy: 15, Medium: 20, Hard: 30 };
const DEFAULT_TARGET_MINUTES = 20;

// What one hint costs, by level.
function hintCost(level) {
  if (level <= 1) return 0;
  if (level === 2) return 5;
  return 10;
}

// Minutes a timed run aims for, from the case's label.
function targetMinutesFor(label) {
  return TARGET_MINUTES[label] ?? DEFAULT_TARGET_MINUTES;
}

// The target for a run: a number for timed runs, null for the others.
function runTargetMinutes(mode, label) {
  return mode === "timed" ? targetMinutesFor(label) : null;
}

// Found clues the case doesn't require.
// new Set drops duplicates, so a clue counts once.
function countExtraClues(foundClueIds, requiredClues) {
  const required = new Set(requiredClues ?? []);
  return [...new Set(foundClueIds)].filter((id) => !required.has(id)).length;
}

// 1 point per full minute left under the target, 0 when over or not timed.
// Example: target 15 minutes, finished in 12:30, so 150 seconds left: 2 points.
function timeBonus(targetMinutes, elapsedSeconds) {
  if (targetMinutes == null || elapsedSeconds == null) return 0;
  const secondsLeft = targetMinutes * 60 - elapsedSeconds;
  return secondsLeft > 0 ? Math.floor(secondsLeft / 60) : 0;
}

// Returns { score, scoreBreakdown }. The breakdown parts add up to the score
// before the floor at 0. targetMinutes is null for untimed runs.
function scoreRun({ hintLevels = [], wrongAccusations = 0, extraClues = 0, targetMinutes = null, elapsedSeconds = null }) {
  const scoreBreakdown = {
    base: START_SCORE,
    hints: -hintLevels.reduce((sum, level) => sum + hintCost(level), 0),
    wrongAccusations: -WRONG_ACCUSATION_PENALTY * wrongAccusations,
    extraClues: EXTRA_CLUE_BONUS * extraClues,
    timeBonus: timeBonus(targetMinutes, elapsedSeconds),
  };
  // Negating 0 gives -0; turn it back into a plain 0.
  for (const key of Object.keys(scoreBreakdown)) scoreBreakdown[key] += 0;
  const total = Object.values(scoreBreakdown).reduce((sum, part) => sum + part, 0);
  return { score: Math.max(0, total), scoreBreakdown };
}

module.exports = {
  hintCost,
  targetMinutesFor,
  runTargetMinutes,
  countExtraClues,
  timeBonus,
  scoreRun,
};
