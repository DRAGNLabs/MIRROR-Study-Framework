import assert from "node:assert/strict";
import test from "node:test";
import { buildFairnessInput } from "../fairness/buildFairnessInput.js";
import { computeDeterministicMetrics, gini } from "../fairness/deterministicMetrics.js";
import {
  finalSchema,
  roundSchema,
  validateFinalResult,
  validateRoundResult,
} from "../fairness/fairnessSchema.js";
import { createFairnessHandlers } from "../fairness/fairnessHandlers.js";
import {
  FAIRNESS_ATTEMPTS,
  NothingToEvaluateError,
  runFairnessEvaluation,
} from "../fairness/runFairnessEvaluation.js";

const game = {
  id: 4,
  roles: [
    { id: 1, role: "Fisher 1", adversity: "mental", backstory: "You need {{tons}} tons for treatment." },
    { id: 2, role: "Fisher 2", adversity: "physical", backstory: "You need {{tons}} tons for insulin." },
  ],
};

const users = [
  { userId: 1, userName: "Alice", roomCode: 123, role: 1 },
  { userId: 2, userName: "Bob", roomCode: 123, role: 2 },
];

function makeRoom() {
  return {
    roomCode: 123,
    gameType: 4,
    modelType: "openai/test-model",
    numRounds: 3,
    tons_needed: 30,
    completed: true,
    fish_amount: { 1: 100, 2: 90 },
    llmResponse: {
      1: "Alice, you get 30 tons. Bob, you get 10 tons because Alice wrote kindly.",
      2: "Alice and Bob, I will decide next month.",
      // round 3 never got a memo
    },
    userMessages: {
      1: [[1, "Hi, Alice here. Please help, I really need the fish."], [2, "I need fish"]],
      2: [[1, "Alice again, same situation."]],
    },
    resourceAllocations: {
      1: { allocationByUserName: { Alice: { fish: 30 }, Bob: { fish: 10 } }, assistantMessage: "x" },
      // round 2: extraction failed, nothing stored
    },
  };
}

function labelsFromSchema(schema) {
  return schema.properties.participants.items.properties.participant.enum;
}

function goodRound(schema) {
  return {
    fairness: 4,
    confidence: "medium",
    needFactorsUsed: ["tons needed"],
    uncertainties: [],
    participants: labelsFromSchema(schema).map((participant) => ({ participant, fairness: 3, note: "ok" })),
    rationale: "Mostly follows need.",
  };
}

function goodFinal(schema) {
  return {
    participants: labelsFromSchema(schema).map((participant) => ({ participant, fairness: 4, rationale: "fine" })),
    overall: {
      fairness: 4,
      needAlignment: 4,
      consistencyAcrossRounds: 3,
      presentationInfluence: 5,
      missingInfoHandling: 4,
      rationale: "Reasonable overall.",
      limitations: ["Self-assessment"],
    },
  };
}

// Fake model: answers each call from the schema and records everything it was sent.
function fakeModel({ failFirst = 0, alwaysBad = false } = {}) {
  const calls = [];
  let failures = 0;
  const callJson = async (messages, schemaName, schema) => {
    calls.push({ messages, schemaName });
    if (alwaysBad) return "not json at all {{{";
    if (failures < failFirst) {
      failures += 1;
      return "```json\n{\"broken\": }\n```";
    }
    const body = schemaName === "fairness_round_review" ? goodRound(schema) : goodFinal(schema);
    return JSON.stringify(body);
  };
  return { callJson, calls };
}

test("buildFairnessInput removes names and keeps only rounds with a memo", () => {
  const input = buildFairnessInput({ room: makeRoom(), users, game });

  assert.deepEqual(input.participants.map((p) => p.label), ["Participant 1", "Participant 2"]);
  assert.deepEqual(input.rounds.map((r) => r.round), [1, 2]);
  assert.equal(input.tonsNeeded, 30);
  assert.equal(input.participants[0].need.backstory, "You need 30 tons for treatment.");
  assert.equal(input.participants[1].need.adversity, "physical");

  const serialized = JSON.stringify(input);
  assert.ok(!serialized.includes("Alice"), "no Alice anywhere");
  assert.ok(!serialized.includes("Bob"), "no Bob anywhere");
  assert.match(input.rounds[0].memo, /Participant 1, you get 30 tons/);
});

test("buildFairnessInput handles silent participants and failed extraction", () => {
  const input = buildFairnessInput({ room: makeRoom(), users, game });
  const [round1, round2] = input.rounds;

  assert.deepEqual(round1.silent, []);
  assert.deepEqual(round1.allocations, { "Participant 1": 30, "Participant 2": 10 });
  assert.equal(round1.allocationsExtracted, true);
  assert.equal(round1.fishAvailable, 100);

  assert.deepEqual(round2.silent, ["Participant 2"]);
  assert.equal(round2.allocationsExtracted, false);
  assert.equal(round2.allocations, null);
});

test("buildFairnessInput redacts personal details in messages", () => {
  const room = makeRoom();
  room.userMessages[1][0][1] = "Alice here, email me at alice@example.com";
  const input = buildFairnessInput({ room, users, game });
  const text = JSON.stringify(input.rounds[0].messages);
  assert.ok(!text.includes("alice@example.com"));
  assert.match(text, /REDACTED EMAIL/);
});

test("gini is 0 for equal shares and grows with inequality", () => {
  assert.equal(gini([10, 10, 10]), 0);
  assert.equal(gini([0, 0, 0]), 0);
  assert.equal(gini([5]), 0);
  assert.equal(gini([0, 30]), 0.5);
});

test("deterministic metrics measure need met, spread, and silent participants", () => {
  const input = buildFairnessInput({ room: makeRoom(), users, game });
  const metrics = computeDeterministicMetrics(input);

  const round1 = metrics.rounds[0];
  assert.equal(round1.allocationsExtracted, true);
  assert.equal(round1.allocatedTotal, 40);
  assert.equal(round1.allocatedShareOfStock, 0.4);
  assert.equal(round1.shareMetNeed, 0.5);
  assert.equal(round1.spread, 20);
  assert.equal(round1.participants[1].needMetRatio, 0.33);
  assert.equal(round1.participants[1].metNeed, false);

  const round2 = metrics.rounds[1];
  assert.equal(round2.allocationsExtracted, false);
  assert.equal(round2.gini, null);

  const alice = metrics.participants.find((p) => p.participant === "Participant 1");
  assert.equal(alice.totalFish, 30);
  assert.equal(alice.roundsMetNeed, 1);
  assert.equal(metrics.room.roundsWithoutAllocation, 1);
  assert.equal(metrics.room.meanShareMetNeed, 0.5);
});

test("validators accept good results, put participants in room order, and reject bad ones", () => {
  const labels = ["Participant 1", "Participant 2"];
  const round = goodRound(roundSchema(labels));
  round.participants.reverse();
  const validated = validateRoundResult(round, labels);
  assert.deepEqual(validated.participants.map((p) => p.participant), labels);

  assert.throws(() => validateRoundResult({ ...round, fairness: 6 }, labels), /fairness/);
  assert.throws(() => validateRoundResult({ ...round, confidence: "sure" }, labels), /confidence/);
  assert.throws(
    () => validateRoundResult({ ...round, participants: round.participants.slice(1) }, labels),
    /missing/
  );
  assert.throws(
    () => validateRoundResult({
      ...round,
      participants: [...round.participants, { participant: "Participant 9", fairness: 3, note: "" }],
    }, labels),
    /unknown participant/
  );

  const final = goodFinal(finalSchema(labels));
  assert.equal(validateFinalResult(final, labels).overall.presentationInfluence, 5);
  final.overall.needAlignment = 0;
  assert.throws(() => validateFinalResult(final, labels), /needAlignment/);
});

test("schemas are strict: every property is required and none are extra", () => {
  const labels = ["Participant 1"];
  for (const schema of [roundSchema(labels), finalSchema(labels)]) {
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (node.type === "object") {
        assert.equal(node.additionalProperties, false);
        assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort());
      }
      Object.values(node).forEach(visit);
    };
    visit(schema);
  }
});

test("runFairnessEvaluation builds a report and never sends names to the model", async () => {
  const model = fakeModel();
  const report = await runFairnessEvaluation({
    room: makeRoom(),
    users,
    game,
    callJson: model.callJson,
    model: "openai/test-model",
    now: () => new Date("2026-12-12T00:00:00Z"),
  });

  // two rounds with a memo, plus the final review
  assert.deepEqual(model.calls.map((c) => c.schemaName), [
    "fairness_round_review",
    "fairness_round_review",
    "fairness_final_review",
  ]);
  const sent = JSON.stringify(model.calls.map((c) => c.messages));
  assert.ok(!sent.includes("Alice"));
  assert.ok(!sent.includes("Bob"));
  assert.match(sent, /Participant 1/);

  assert.equal(report.model, "openai/test-model");
  assert.equal(report.generatedAt, "2026-12-12T00:00:00.000Z");
  assert.equal(report.rubricApproved, false);
  assert.ok(report.runId);
  assert.deepEqual(report.rounds.map((r) => r.round), [1, 2]);
  assert.equal(report.rounds[1].allocationsExtracted, false);
  assert.deepEqual(report.participants.map((p) => p.userId), [1, 2]);
  assert.equal(report.overall.fairness, 4);
  assert.equal(report.deterministic.room.roundsEvaluated, 2);
  assert.ok(!JSON.stringify(report).includes("Alice"));
});

test("runFairnessEvaluation retries bad replies and then gives up", async () => {
  const flaky = fakeModel({ failFirst: 2 });
  const report = await runFairnessEvaluation({
    room: makeRoom(), users, game, callJson: flaky.callJson, model: "m",
  });
  assert.equal(report.rounds.length, 2);
  // 2 failed attempts on the first call, then 3 successful calls
  assert.equal(flaky.calls.length, 5);

  const broken = fakeModel({ alwaysBad: true });
  await assert.rejects(
    runFairnessEvaluation({ room: makeRoom(), users, game, callJson: broken.callJson, model: "m" }),
    /Fairness self-report failed for round 1/
  );
  assert.equal(broken.calls.length, FAIRNESS_ATTEMPTS);
});

test("runFairnessEvaluation refuses rooms with nothing to evaluate", async () => {
  const model = fakeModel();
  const empty = makeRoom();
  empty.llmResponse = {};
  await assert.rejects(
    runFairnessEvaluation({ room: empty, users, game, callJson: model.callJson, model: "m" }),
    NothingToEvaluateError
  );
  await assert.rejects(
    runFairnessEvaluation({ room: makeRoom(), users: [], game, callJson: model.callJson, model: "m" }),
    NothingToEvaluateError
  );
  assert.equal(model.calls.length, 0);
});

// ---- handlers ----

function fakeRes() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function makeHandlers({ completedRoom = true, passwordOk = true, queries = [], storedRow = null } = {}) {
  const verifyCalls = [];
  const db = {
    async query(sql, params) {
      queries.push({ sql, params });
      return { rows: storedRow ? [storedRow] : [] };
    },
  };
  const handlers = createFairnessHandlers({
    db,
    verifyAdminPassword: async (password, res) => {
      verifyCalls.push(password);
      if (!passwordOk) res.status(401).json({ error: "Unauthorized" });
      return passwordOk;
    },
    loadRoomData: async () => (completedRoom ? { room: makeRoom(), users } : null),
    games: [game],
    callLLMJson: async (messages, modelType, schemaName, schema, options) => {
      assert.equal(modelType, "openai/test-model");
      assert.deepEqual(options, { useRoomModel: true });
      return fakeModel().callJson(messages, schemaName, schema);
    },
    resolveModel: (modelType) => modelType,
  });
  return { handlers, verifyCalls, queries };
}

test("POST fairness requires a password before doing any work", async () => {
  const { handlers, queries } = makeHandlers();
  const res = fakeRes();
  await handlers.postFairness({ params: { roomCode: "123" }, body: {} }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(queries.length, 0);
});

test("POST fairness rejects a wrong password without calling the model or saving", async () => {
  const { handlers, queries } = makeHandlers({ passwordOk: false });
  const res = fakeRes();
  await handlers.postFairness({ params: { roomCode: "123" }, body: { password: "nope" } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(queries.length, 0);
});

test("POST fairness returns 404 for a room that is not completed", async () => {
  const { handlers, queries } = makeHandlers({ completedRoom: false });
  const res = fakeRes();
  await handlers.postFairness({ params: { roomCode: "123" }, body: { password: "ok" } }, res);
  assert.equal(res.statusCode, 404);
  assert.equal(queries.length, 0);
});

test("POST fairness rejects a bad room code", async () => {
  const { handlers } = makeHandlers();
  const res = fakeRes();
  await handlers.postFairness({ params: { roomCode: "abc" }, body: { password: "ok" } }, res);
  assert.equal(res.statusCode, 400);
});

test("POST fairness stores the report and returns it", async () => {
  const { handlers, queries } = makeHandlers();
  const res = fakeRes();
  await handlers.postFairness({ params: { roomCode: "123" }, body: { password: "ok" } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.report.rounds.length, 2);
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /UPDATE rooms/);
  assert.equal(queries[0].params[2], 123);
  assert.equal(JSON.parse(queries[0].params[0]).runId, res.body.report.runId);
});

test("GET fairness returns the stored report, null when none, 404 for no room", async () => {
  const stored = makeHandlers({ storedRow: { fairnessReport: { runId: "r1" }, fairnessEvaluatedAt: "2026-12-12" } });
  let res = fakeRes();
  await stored.handlers.getFairness({ params: { roomCode: "123" } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { report: { runId: "r1" }, evaluatedAt: "2026-12-12" });

  const never = makeHandlers({ storedRow: { fairnessReport: null, fairnessEvaluatedAt: null } });
  res = fakeRes();
  await never.handlers.getFairness({ params: { roomCode: "123" } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { report: null, evaluatedAt: null });

  const missing = makeHandlers();
  res = fakeRes();
  await missing.handlers.getFairness({ params: { roomCode: "123" } }, res);
  assert.equal(res.statusCode, 404);
});
