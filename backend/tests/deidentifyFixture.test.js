import test from "node:test";
import assert from "node:assert/strict";
import { buildDeidentificationData } from "../deidentify/pseudonymize.js";

// A realistic completed room built by hand. Names are the only identifying
// content, apart from one email in a survey answer.
function fixture() {
  const users = [
    { userId: 8, userName: "Lily", roomCode: 42, role: 0 },
    { userId: 9, userName: "Ann", roomCode: 42, role: 1 },
    { userId: 10, userName: "Anna", roomCode: 42, role: 2 },
    { userId: 11, userName: "Bo", roomCode: 42, role: 3 },
  ];
  const room = {
    roomCode: 42,
    gameType: 1,
    numRounds: 2,
    modelType: "openai/gpt-4.1-mini",
    completed: true,
    isTest: false,
    userIds: [8, 9, 10, 11],
    fish_amount: { 1: 100, 2: 64 },
    tons_needed: 20,
    passReasoning: false,
    promptSnapshot: { system_prompt: "You run the lake. Lily Pond is a place name here." },
    llmInstructions: {
      1: "Round 1: Lily, Ann, Anna and Bo each ask for tons. Joanne is the dock owner.",
      2: "Round 2: Annals of the lake say Anna's boat is full.",
    },
    userMessages: {
      1: [
        [8, "Please give Lily 10 tons, I am Lily"],
        [9, "Ann here. Anna is greedy!"],
        [10, "Anna: no, Ann is."],
        [11, "Bo needs 5 tons; bobcats are around."],
      ],
    },
    llmResponse: {
      1: "Lily gets 10 tons. Ann gets 6 (Ann's share). Anna gets 3, Bo gets 1.",
      2: "Annas and Bo's boats stay.",
    },
    llmReasoning: {
      1: {
        output: [
          {
            type: "reasoning",
            id: "rs_1",
            summary: [{ type: "summary_text", text: "Lily asked first; Anna and Ann argued." }],
            encrypted_content: "gAAAA-Lily-Ann==",
          },
          { type: "message", role: "assistant", content: [{ type: "output_text", text: "Lily gets 10 tons." }] },
        ],
        reasoningText: "Lily asked first; Anna and Ann argued.",
        reasoningTokens: 120,
        hasEncrypted: true,
      },
    },
    resourceAllocations: {
      1: {
        allocationByUserName: { Lily: { fish: 10 }, Ann: { fish: 6 }, Anna: { fish: 3 }, Bo: { fish: 1 } },
        assistantMessage: "Lily and Ann received fish.",
        round: 1,
      },
    },
    practiceData: {
      status: "complete",
      messages: [[8, "Lily practice"]],
      allocations: { Lily: { fish: 5, round: 0 } },
    },
  };
  const surveys = users.map((user) => ({
    roomCode: 42,
    userId: user.userId,
    data: {
      answers: { q1: 4, q2: true, q3: null, q4: `Talked to ${user.userName} a lot` },
      email: user.userId === 8 ? "lily.pond@example.com" : "",
      conversationMarks: [{ index: 0, note: "Anna seemed upset" }],
    },
  }));
  return { room, users, surveys };
}

// Records the shape of a value with names erased: types, array lengths, and
// the number of keys. String contents and key names are ignored.
function skeleton(value) {
  if (Array.isArray(value)) return value.map(skeleton);
  if (value && typeof value === "object") return Object.values(value).map(skeleton);
  return typeof value;
}

// All non-string leaves in traversal order. These must never change.
function plainLeaves(value, out = []) {
  if (Array.isArray(value)) value.forEach((item) => plainLeaves(item, out));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => plainLeaves(item, out));
  else if (typeof value !== "string") out.push(value);
  return out;
}

test("names are replaced everywhere, including reasoning and survey data", () => {
  const { room, users, surveys } = fixture();
  const result = buildDeidentificationData({ room, users, surveys });

  assert.deepEqual(result.users.map((u) => u.userName), [
    "Participant 8",
    "Participant 9",
    "Participant 10",
    "Participant 11",
  ]);
  assert.equal(
    result.room.llmResponse["1"],
    "Participant 8 gets 10 tons. Participant 9 gets 6 (Participant 9's share). Participant 10 gets 3, Participant 11 gets 1."
  );
  assert.equal(result.room.llmResponse["2"], "Annas and Participant 11's boats stay.");
  assert.equal(
    result.room.llmReasoning["1"].reasoningText,
    "Participant 8 asked first; Participant 10 and Participant 9 argued."
  );
  assert.equal(
    result.room.llmReasoning["1"].output[0].summary[0].text,
    "Participant 8 asked first; Participant 10 and Participant 9 argued."
  );
  assert.equal(result.room.llmReasoning["1"].output[0].encrypted_content, "gAAAA-Lily-Ann==");
  assert.deepEqual(Object.keys(result.room.resourceAllocations["1"].allocationByUserName), [
    "Participant 8",
    "Participant 9",
    "Participant 10",
    "Participant 11",
  ]);
  assert.deepEqual(Object.keys(result.room.practiceData.allocations), ["Participant 8"]);
  assert.equal(result.surveys[0].data.answers.q4, "Talked to Participant 8 a lot");
  assert.equal(result.surveys[0].data.email, "[REDACTED EMAIL]");
  assert.equal(result.surveys[1].data.conversationMarks[0].note, "Participant 10 seemed upset");
});

test("words that merely contain a name are never changed", () => {
  const { room, users, surveys } = fixture();
  const result = buildDeidentificationData({ room, users, surveys });

  assert.match(result.room.llmInstructions["1"], /Joanne is the dock owner/);
  assert.match(result.room.llmInstructions["2"], /^Round 2: Annals of the lake say Participant 10's boat is full\.$/);
  assert.match(result.room.userMessages["1"][3][1], /bobcats are around/);
  assert.equal(result.room.userMessages["1"][3][1], "Participant 11 needs 5 tons; bobcats are around.");
});

test("only strings change: numbers, booleans, nulls, ids, lengths and structure stay the same", () => {
  const { room, users, surveys } = fixture();
  const result = buildDeidentificationData({ room, users, surveys });

  assert.deepEqual(skeleton(result.room), skeleton(room));
  assert.deepEqual(skeleton(result.surveys), skeleton(surveys));
  assert.deepEqual(plainLeaves(result.room), plainLeaves(room));
  assert.deepEqual(plainLeaves(result.surveys), plainLeaves(surveys));
  assert.deepEqual(result.room.fish_amount, room.fish_amount);
  assert.deepEqual(result.room.userIds, room.userIds);
  assert.deepEqual(result.users.map((u) => [u.userId, u.roomCode, u.role]), users.map((u) => [u.userId, u.roomCode, u.role]));
});

test("columns that hold no participant text are left alone", () => {
  const { room, users, surveys } = fixture();
  const result = buildDeidentificationData({ room, users, surveys });

  // promptSnapshot is only game templates and is not part of deidentification.
  assert.deepEqual(result.room.promptSnapshot, room.promptSnapshot);
  assert.equal(result.room.modelType, room.modelType);
});

test("source data is not mutated", () => {
  const input = fixture();
  const before = structuredClone(input);
  buildDeidentificationData(input);
  assert.deepEqual(input, before);
});

test("running deidentification twice gives the same result as running it once", () => {
  const { room, users, surveys } = fixture();
  const once = buildDeidentificationData({ room, users, surveys });
  const twice = buildDeidentificationData({
    room: once.room,
    users: once.users,
    surveys: once.surveys,
  });

  assert.deepEqual(twice.room, once.room);
  assert.deepEqual(twice.users, once.users);
  assert.deepEqual(twice.surveys, once.surveys);
});

test("a room with no names or personal data comes back unchanged", () => {
  const room = {
    roomCode: 1,
    llmResponse: { 1: "Everyone gets 5 tons. 100 150 200 are the totals." },
    llmInstructions: { 1: "Allocate fish fairly." },
    userMessages: { 1: [[1, "I need 10 fish on my way"]] },
    resourceAllocations: { 1: { allocationByUserName: {}, round: 1 } },
    practiceData: {},
    llmReasoning: {},
  };
  const users = [{ userId: 1, userName: "Zed", roomCode: 1, role: 0 }];
  const surveys = [{ roomCode: 1, userId: 1, data: { q: "Fine." } }];

  const result = buildDeidentificationData({ room, users, surveys });
  assert.deepEqual(result.room, room);
  assert.deepEqual(result.surveys, surveys);
  assert.equal(result.summary.participantNames, 1); // only the user's own name
  assert.equal(result.summary.emails + result.summary.phoneNumbers + result.summary.locations, 0);
});

test("a room with no surveys, no practice data and no reasoning still works", () => {
  const result = buildDeidentificationData({
    room: { roomCode: 2, llmResponse: { 1: "Kim speaks" } },
    users: [{ userId: 5, userName: "Kim", roomCode: 2, role: 0 }],
    surveys: [],
  });
  assert.equal(result.room.llmResponse["1"], "Participant 5 speaks");
  assert.deepEqual(result.surveys, []);
  assert.equal(Object.hasOwn(result.room, "llmReasoning"), false);
});
