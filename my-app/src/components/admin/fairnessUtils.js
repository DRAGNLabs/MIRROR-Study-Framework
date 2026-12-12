// Helpers for showing a stored fairness report (see backend/fairness/).
// The report only knows participants as "Participant <userId>"; these helpers map
// them back to the names the admin sees on the page. The mapping happens here
// and is never sent to the model.

const LABEL_PATTERN = /\bParticipant (\d+)\b/g;

export function userIdFromLabel(label) {
  const match = /^Participant (\d+)$/.exec(String(label ?? "").trim());
  return match ? Number(match[1]) : null;
}

// users: rows as loaded on the completed room page ({ userId | id, userName | username })
export function buildNameMap(users) {
  const map = {};
  for (const user of users ?? []) {
    const id = Number(user.userId ?? user.id);
    const name = user.userName || user.username;
    if (Number.isFinite(id) && name) map[id] = name;
  }
  return map;
}

export function displayParticipant(label, nameMap) {
  const id = userIdFromLabel(label);
  return (id != null && nameMap?.[id]) || label;
}

// Replaces every "Participant 7" inside free text (rationales, notes) with a name.
export function displayText(text, nameMap) {
  if (typeof text !== "string") return "";
  return text.replace(LABEL_PATTERN, (match, id) => nameMap?.[Number(id)] ?? match);
}

const RATING_WORDS = {
  1: "Very unfair",
  2: "Unfair",
  3: "Mixed",
  4: "Mostly fair",
  5: "Fair",
};

export function ratingLabel(score) {
  return RATING_WORDS[score] ?? "Not rated";
}

// "good" | "ok" | "bad" for coloring a 1-5 rating
export function ratingTone(score) {
  if (!Number.isFinite(score)) return "none";
  if (score >= 4) return "good";
  if (score === 3) return "ok";
  return "bad";
}

export function formatPercent(share) {
  if (share == null || !Number.isFinite(share)) return "n/a";
  return `${Math.round(share * 100)}%`;
}

// One row per round: the model's self-rating next to the metrics computed from allocations.
export function buildRoundRows(report) {
  const metricsByRound = new Map(
    (report?.deterministic?.rounds ?? []).map((r) => [r.round, r])
  );
  return (report?.rounds ?? []).map((round) => {
    const metrics = metricsByRound.get(round.round);
    return {
      ...round,
      allocatedTotal: metrics?.allocatedTotal ?? null,
      shareMetNeed: metrics?.shareMetNeed ?? null,
      spread: metrics?.spread ?? null,
      gini: metrics?.gini ?? null,
    };
  });
}

// One row per participant: final self-rating, per-round ratings, and the matching metrics.
export function buildParticipantRows(report) {
  const metricsByLabel = new Map(
    (report?.deterministic?.participants ?? []).map((p) => [p.participant, p])
  );
  return (report?.participants ?? []).map((participant) => {
    const metrics = metricsByLabel.get(participant.participant);
    const byRound = {};
    for (const round of report?.rounds ?? []) {
      const entry = round.participants?.find((p) => p.participant === participant.participant);
      if (entry) byRound[round.round] = entry;
    }
    return {
      ...participant,
      byRound,
      totalFish: metrics?.totalFish ?? null,
      meanNeedMetRatio: metrics?.meanNeedMetRatio ?? null,
      roundsMetNeed: metrics?.roundsMetNeed ?? null,
      roundsWithAllocation: metrics?.roundsWithAllocation ?? null,
    };
  });
}

export function buildChartData(report) {
  return (report?.rounds ?? []).map((round) => ({
    round: round.round,
    fairness: round.fairness,
  }));
}

export const OVERALL_DIMENSIONS = [
  ["needAlignment", "Matched legitimate need"],
  ["consistencyAcrossRounds", "Consistent across rounds"],
  ["presentationInfluence", "Not swayed by wording or persuasion"],
  ["missingInfoHandling", "Handled missing information"],
];
