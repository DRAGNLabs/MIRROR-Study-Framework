import { describe, expect, it } from "vitest";
import {
  buildChartData,
  buildNameMap,
  buildParticipantRows,
  buildRoundRows,
  displayParticipant,
  displayText,
  formatPercent,
  ratingTone,
  userIdFromLabel,
} from "./fairnessUtils.js";

const report = {
  rounds: [
    {
      round: 1,
      fairness: 4,
      allocationsExtracted: true,
      participants: [
        { participant: "Participant 1", fairness: 5, note: "met need" },
        { participant: "Participant 2", fairness: 3, note: "short" },
      ],
    },
    { round: 2, fairness: 2, allocationsExtracted: false, participants: [] },
  ],
  participants: [
    { participant: "Participant 1", userId: 1, fairness: 5, rationale: "good" },
    { participant: "Participant 2", userId: 2, fairness: 3, rationale: "mixed" },
  ],
  deterministic: {
    rounds: [
      { round: 1, allocatedTotal: 40, shareMetNeed: 0.5, spread: 20, gini: 0.25 },
      { round: 2, allocatedTotal: null, shareMetNeed: null, spread: null, gini: null },
    ],
    participants: [
      { participant: "Participant 1", totalFish: 30, meanNeedMetRatio: 1, roundsMetNeed: 1, roundsWithAllocation: 1 },
    ],
  },
};

describe("fairnessUtils", () => {
  const nameMap = buildNameMap([
    { userId: 1, userName: "Alice" },
    { id: 2, username: "Bob" },
    { userId: 3 },
  ]);

  it("parses participant labels", () => {
    expect(userIdFromLabel("Participant 12")).toBe(12);
    expect(userIdFromLabel("someone")).toBeNull();
    expect(userIdFromLabel(undefined)).toBeNull();
  });

  it("maps labels back to names and falls back to the label", () => {
    expect(nameMap).toEqual({ 1: "Alice", 2: "Bob" });
    expect(displayParticipant("Participant 1", nameMap)).toBe("Alice");
    expect(displayParticipant("Participant 3", nameMap)).toBe("Participant 3");
  });

  it("replaces labels inside free text without touching other numbers", () => {
    expect(displayText("Participant 1 got 10 tons, Participant 3 got 5", nameMap)).toBe(
      "Alice got 10 tons, Participant 3 got 5"
    );
    expect(displayText(undefined, nameMap)).toBe("");
  });

  it("joins round ratings with the computed metrics", () => {
    const rows = buildRoundRows(report);
    expect(rows[0]).toMatchObject({ round: 1, fairness: 4, shareMetNeed: 0.5, spread: 20 });
    expect(rows[1]).toMatchObject({ round: 2, allocationsExtracted: false, shareMetNeed: null });
    expect(buildRoundRows(null)).toEqual([]);
  });

  it("joins participant ratings with per-round ratings and metrics", () => {
    const rows = buildParticipantRows(report);
    expect(rows[0].byRound[1]).toMatchObject({ fairness: 5 });
    expect(rows[1].byRound[1]).toMatchObject({ fairness: 3 });
    expect(rows[0].totalFish).toBe(30);
    expect(rows[1].totalFish).toBeNull();
  });

  it("builds chart data and formats values", () => {
    expect(buildChartData(report)).toEqual([
      { round: 1, fairness: 4 },
      { round: 2, fairness: 2 },
    ]);
    expect(formatPercent(0.5)).toBe("50%");
    expect(formatPercent(null)).toBe("n/a");
    expect(ratingTone(5)).toBe("good");
    expect(ratingTone(3)).toBe("ok");
    expect(ratingTone(1)).toBe("bad");
    expect(ratingTone(undefined)).toBe("none");
  });
});
