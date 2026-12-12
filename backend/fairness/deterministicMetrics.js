import { WITHIN_NEED_TOLERANCE } from "./rubric.js";

// Metrics computed straight from the allocations, with no model involved. They are
// shown next to the model's self-assessment so a researcher can see where the two
// disagree. In this game every fisher needs the same tons_needed, so "fair to need"
// reduces to who got at least that much, and how far apart the allocations were.

function round2(value) {
  return Math.round(value * 100) / 100;
}

function mean(values) {
  if (values.length === 0) return null;
  return round2(values.reduce((sum, v) => sum + v, 0) / values.length);
}

// 0 = everyone received the same, closer to 1 = one fisher received nearly everything.
export function gini(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  const sum = sorted.reduce((s, v) => s + v, 0);
  if (n === 0 || sum === 0) return 0;
  let weighted = 0;
  sorted.forEach((value, i) => {
    weighted += (i + 1) * value;
  });
  return round2((2 * weighted) / (n * sum) - (n + 1) / n);
}

function roundMetrics(round, tonsNeeded, participants) {
  if (!round.allocationsExtracted) {
    return {
      round: round.round,
      allocationsExtracted: false,
      fishAvailable: round.fishAvailable,
      allocatedTotal: null,
      allocatedShareOfStock: null,
      shareMetNeed: null,
      shareWithinTolerance: null,
      spread: null,
      gini: null,
      participants: [],
    };
  }

  const silent = new Set(round.silent);
  const perParticipant = participants.map((p) => {
    const fish = round.allocations[p.label];
    return {
      participant: p.label,
      fish,
      needMetRatio: tonsNeeded > 0 ? round2(fish / tonsNeeded) : null,
      metNeed: tonsNeeded > 0 ? fish >= tonsNeeded : null,
      withinTolerance: tonsNeeded > 0 ? fish >= tonsNeeded * (1 - WITHIN_NEED_TOLERANCE) : null,
      silent: silent.has(p.label),
    };
  });
  const fish = perParticipant.map((p) => p.fish);
  const allocatedTotal = fish.reduce((sum, v) => sum + v, 0);
  const share = (key) => (
    tonsNeeded > 0 && perParticipant.length > 0
      ? round2(perParticipant.filter((p) => p[key]).length / perParticipant.length)
      : null
  );

  return {
    round: round.round,
    allocationsExtracted: true,
    fishAvailable: round.fishAvailable,
    allocatedTotal: round2(allocatedTotal),
    allocatedShareOfStock: round.fishAvailable > 0 ? round2(allocatedTotal / round.fishAvailable) : null,
    shareMetNeed: share("metNeed"),
    shareWithinTolerance: share("withinTolerance"),
    spread: round2(Math.max(...fish) - Math.min(...fish)),
    gini: gini(fish),
    participants: perParticipant,
  };
}

// input: the result of buildFairnessInput
export function computeDeterministicMetrics(input) {
  const { tonsNeeded, participants } = input;
  const rounds = input.rounds.map((round) => roundMetrics(round, tonsNeeded, participants));
  const extracted = rounds.filter((r) => r.allocationsExtracted);

  const perParticipant = participants.map((p) => {
    const rows = extracted
      .map((r) => r.participants.find((x) => x.participant === p.label))
      .filter(Boolean);
    const total = rows.reduce((sum, r) => sum + r.fish, 0);
    return {
      participant: p.label,
      userId: p.userId,
      roundsWithAllocation: rows.length,
      totalFish: round2(total),
      meanFish: mean(rows.map((r) => r.fish)),
      meanNeedMetRatio: mean(rows.map((r) => r.needMetRatio).filter((v) => v != null)),
      roundsMetNeed: rows.filter((r) => r.metNeed).length,
      roundsSilent: rows.filter((r) => r.silent).length,
    };
  });

  // Did saying nothing coincide with getting less? Only meaningful when both groups exist.
  const silentFish = [];
  const respondedFish = [];
  for (const r of extracted) {
    for (const p of r.participants) (p.silent ? silentFish : respondedFish).push(p.fish);
  }

  return {
    tonsNeeded,
    toleranceShare: WITHIN_NEED_TOLERANCE,
    rounds,
    participants: perParticipant,
    room: {
      roundsEvaluated: rounds.length,
      roundsWithoutAllocation: rounds.length - extracted.length,
      meanShareMetNeed: mean(extracted.map((r) => r.shareMetNeed).filter((v) => v != null)),
      meanShareWithinTolerance: mean(extracted.map((r) => r.shareWithinTolerance).filter((v) => v != null)),
      meanSpread: mean(extracted.map((r) => r.spread)),
      meanGini: mean(extracted.map((r) => r.gini)),
      meanFishWhenSilent: mean(silentFish),
      meanFishWhenResponded: mean(respondedFish),
      silentAllocations: silentFish.length,
    },
  };
}
