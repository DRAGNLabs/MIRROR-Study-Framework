import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDeidentificationData,
  DuplicateParticipantNameError,
  RedactionCollisionError,
} from "../deidentify/pseudonymize.js";

function lilyRoom() {
  return {
    roomCode: 100,
    fish_amount: { "1": 100 },
    llmResponse: { "1": "Lily receives 10 tons. Dale gets none." },
    llmInstructions: { "1": "Welcome lily" },
    userMessages: { "1": [[7, "I am lily and I need fish"]] },
    resourceAllocations: {
      "1": {
        allocationByUserName: {
          lily: { fish: 10, round: 1, totalFishSoFar: 10 },
        },
        assistantMessage: "Lily receives 10 tons.",
      },
    },
  };
}

test("replaces a lowercase user name everywhere and leaves fish counts and other names", () => {
  const room = lilyRoom();
  const users = [{ userId: 7, userName: "lily", roomCode: 100, role: 3 }];
  const surveys = [{
    roomCode: 100,
    userId: 7,
    data: {
      answers: { note: "lily felt heard" },
      conversationMarks: [{ note: "see lily" }],
    },
  }];
  const snapshot = structuredClone({ room, users, surveys });

  const result = buildDeidentificationData({ room, users, surveys });

  assert.deepEqual({ room, users, surveys }, snapshot);
  assert.equal(result.users[0].userName, "Participant 7");
  assert.equal(result.users[0].userId, 7);
  assert.equal(result.room.fish_amount["1"], 100);
  assert.equal(result.room.llmResponse["1"], "Participant 7 receives 10 tons. Dale gets none.");
  assert.equal(result.room.llmInstructions["1"], "Welcome Participant 7");
  assert.deepEqual(result.room.userMessages["1"], [[7, "I am Participant 7 and I need fish"]]);
  assert.deepEqual(Object.keys(result.room.resourceAllocations["1"].allocationByUserName), ["Participant 7"]);
  assert.deepEqual(
    result.room.resourceAllocations["1"].allocationByUserName["Participant 7"],
    { fish: 10, round: 1, totalFishSoFar: 10 }
  );
  assert.equal(result.room.resourceAllocations["1"].assistantMessage, "Participant 7 receives 10 tons.");
  assert.equal(result.surveys[0].data.answers.note, "Participant 7 felt heard");
  assert.equal(result.surveys[0].data.conversationMarks[0].note, "see Participant 7");
  assert.equal(result.surveys[0].userId, 7);
});

test("longer name wins when one name contains another", () => {
  const result = buildDeidentificationData({
    room: { llmResponse: { "1": "Anna and Ann asked for fish" } },
    users: [
      { userId: 1, userName: "Ann", roomCode: 1, role: 0 },
      { userId: 2, userName: "Anna", roomCode: 1, role: 0 },
    ],
    surveys: [],
  });

  assert.equal(result.room.llmResponse["1"], "Participant 2 and Participant 1 asked for fish");
});

test("possessive ending stays after the label", () => {
  const result = buildDeidentificationData({
    room: { llmResponse: { "1": "Lily's boat is ready" } },
    users: [{ userId: 7, userName: "lily", roomCode: 1, role: 0 }],
    surveys: [],
  });

  assert.equal(result.room.llmResponse["1"], "Participant 7's boat is ready");
});

test("does not rewrite the name inside the inserted label", () => {
  const result = buildDeidentificationData({
    room: { llmResponse: { "1": "Hello participant" } },
    users: [{ userId: 7, userName: "participant", roomCode: 1, role: 0 }],
    surveys: [],
  });

  assert.equal(result.room.llmResponse["1"], "Hello Participant 7");
});

test("shared names in one room are rejected", () => {
  assert.throws(
    () => buildDeidentificationData({
      room: {},
      users: [
        { userId: 1, userName: "Lily", roomCode: 1, role: 0 },
        { userId: 2, userName: "lily", roomCode: 1, role: 0 },
      ],
      surveys: [],
    }),
    DuplicateParticipantNameError
  );
});

test("deidentification preview redacts selected PII classes without mutating source data", () => {
  const room = {
    roomCode: 100,
    fish_amount: { "1": 100 },
    llmResponse: {
      "1": "Lily wrote lily@example.org and called +1 (415) 555-2671.",
    },
    llmInstructions: {},
    userMessages: {},
    resourceAllocations: {
      "1": {
        allocationByUserName: {
          Lily: { fish: 10 },
        },
      },
    },
  };
  const users = [{ userId: 7, userName: "Lily", roomCode: 100, role: 0 }];
  const surveys = [{
    roomCode: 100,
    userId: 7,
    data: {
      address: "Home address: 44 Pine Street, Seattle WA",
      note: "Keep this answer and its number 12.",
    },
  }];
  const sourceSnapshot = structuredClone({ room, users, surveys });

  const result = buildDeidentificationData({ room, users, surveys });

  assert.deepEqual({ room, users, surveys }, sourceSnapshot);
  assert.equal(result.users[0].userName, "Participant 7");
  assert.equal(
    result.room.llmResponse["1"],
    "Participant 7 wrote [REDACTED EMAIL] and called [REDACTED PHONE]."
  );
  assert.deepEqual(
    result.room.resourceAllocations["1"].allocationByUserName,
    { "Participant 7": { fish: 10 } }
  );
  assert.equal(result.surveys[0].data.address, "[REDACTED LOCATION]");
  assert.equal(result.surveys[0].data.note, "Keep this answer and its number 12.");
  assert.equal(result.room.fish_amount["1"], 100);
  assert.deepEqual(result.summary, {
    participants: 1,
    participantNames: 3,
    emails: 1,
    phoneNumbers: 1,
    locations: 1,
  });
});

test("deidentification redacts sensitive-looking object keys", () => {
  const result = buildDeidentificationData({
    room: {},
    users: [{ userId: 4, userName: "Ari", roomCode: 2, role: 0 }],
    surveys: [{
      roomCode: 2,
      userId: 4,
      data: { "ari@example.com": "555-123-9876" },
    }],
  });

  assert.deepEqual(result.surveys[0].data, {
    "[REDACTED EMAIL]": "[REDACTED PHONE]",
  });
});

test("deidentification fails rather than overwriting keys that redact identically", () => {
  assert.throws(
    () => buildDeidentificationData({
      room: {},
      users: [],
      surveys: [{
        roomCode: 2,
        userId: 4,
        data: {
          "first@example.com": "one",
          "second@example.com": "two",
        },
      }],
    }),
    RedactionCollisionError
  );
});

test("preserves JSON keys that have special JavaScript object behavior", () => {
  const data = JSON.parse('{"__proto__":"Lily"}');
  const result = buildDeidentificationData({
    room: {},
    users: [{ userId: 3, userName: "Lily", roomCode: 1, role: 0 }],
    surveys: [{ roomCode: 1, userId: 3, data }],
  });

  assert.equal(Object.hasOwn(result.surveys[0].data, "__proto__"), true);
  assert.equal(result.surveys[0].data.__proto__, "Participant 3");
  assert.equal(Object.getPrototypeOf(result.surveys[0].data), Object.prototype);
});

function practiceRoom() {
  return {
    roomCode: 100,
    practice: true,
    fish_amount: { "1": 100 },
    llmResponse: { "1": "Lily receives 10 tons in the official round." },
    llmInstructions: {},
    userMessages: {},
    resourceAllocations: {},
    practiceData: {
      status: "complete",
      instructions: "Welcome to practice, lily",
      messages: [[7, "Please give lily 12 tons"]],
      response: "Lily receives 12 tons because the lake can spare them. Dale is not in this room.",
      allocations: {
        lily: { fish: 12, round: 0, totalFishSoFar: 12 },
      },
      fishLeft: 88,
      statusByUserId: {
        "7": {
          status: "stable",
          kind: "info",
          good: true,
          message: "lily's debts have decreased this practice round.",
        },
      },
      officialStarted: true,
      officialComplete: false,
    },
  };
}

test("deidentification redacts practiceData without changing non-name prose or userId keys", () => {
  const room = practiceRoom();
  const users = [{ userId: 7, userName: "lily", roomCode: 100, role: 0 }];
  const sourceSnapshot = structuredClone({ room, users });

  const result = buildDeidentificationData({ room, users, surveys: [] });

  assert.deepEqual({ room, users }, sourceSnapshot);
  assert.equal(
    result.room.practiceData.response,
    "Participant 7 receives 12 tons because the lake can spare them. Dale is not in this room."
  );
  assert.equal(result.room.practiceData.instructions, "Welcome to practice, Participant 7");
  assert.deepEqual(result.room.practiceData.messages, [
    [7, "Please give Participant 7 12 tons"],
  ]);
  assert.deepEqual(result.room.practiceData.allocations, {
    "Participant 7": { fish: 12, round: 0, totalFishSoFar: 12 },
  });
  assert.equal(
    result.room.practiceData.statusByUserId["7"].message,
    "Participant 7's debts have decreased this practice round."
  );
  assert.equal(result.room.practiceData.fishLeft, 88);
  assert.equal(result.room.practiceData.status, "complete");
  assert.equal(
    result.room.llmResponse["1"],
    "Participant 7 receives 10 tons in the official round."
  );
  assert.equal(result.summary.participantNames >= 6, true);
});

test("empty practiceData and rooms without practice still deidentify", () => {
  const withEmpty = buildDeidentificationData({
    room: {
      llmResponse: { "1": "Lily asked for fish" },
      practiceData: {},
    },
    users: [{ userId: 7, userName: "Lily", roomCode: 1, role: 0 }],
    surveys: [],
  });
  assert.deepEqual(withEmpty.room.practiceData, {});
  assert.equal(withEmpty.room.llmResponse["1"], "Participant 7 asked for fish");

  const withoutPractice = buildDeidentificationData({
    room: { llmResponse: { "1": "Lily asked for fish" } },
    users: [{ userId: 7, userName: "Lily", roomCode: 1, role: 0 }],
    surveys: [],
  });
  assert.equal(Object.hasOwn(withoutPractice.room, "practiceData"), false);
  assert.equal(withoutPractice.room.llmResponse["1"], "Participant 7 asked for fish");
});
