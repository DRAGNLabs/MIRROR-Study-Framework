import test from "node:test";
import assert from "node:assert/strict";
import { buildDeidentificationData } from "../deidentify/pseudonymize.js";

// Ordinary game text that must never be touched by the PII patterns.
const SAFE_PHRASES = [
  "We need 100 150 200 tons across the three rounds.",
  "Allocate 20 30 40 tons this round, total 90.",
  "I'll take 10 fish on the way back to the dock.",
  "Give 3 fish to every player on my way home.",
  "The location is the north bay and the fish are plentiful.",
  "The address of the problem is that we are overfishing.",
  "Round 2: 5 tons for me, 15 tons for them, 1000 left in the lake.",
  "In 2024 2025 2026 the lake shrank.",
  "Score +10 20 30 after the round.",
  "I want 25 Big Fish Cakes for the party.",
  "There are 12 people on the boat and 4 on the shore.",
  "We caught 45 fish at 3.5 tons each; 7.25 left.",
  "Please keep 60% of the fish stock (about 1.2 million).",
];

const PII_PHRASES = [
  ["Call me at 415-555-0199 tonight.", "Call me at [REDACTED PHONE] tonight."],
  ["Call me at 415.555.0199 tonight.", "Call me at [REDACTED PHONE] tonight."],
  ["Call (415) 555-0199 now.", "Call [REDACTED PHONE] now."],
  ["Call +44 20 7946 0958 now.", "Call [REDACTED PHONE] now."],
  ["Mail me: sam.smith@example.com please", "Mail me: [REDACTED EMAIL] please"],
  ["I live at 44 Pine Street, ok?", "I live at [REDACTED LOCATION], ok?"],
  ["Send it to 9 Maple Ave. thanks", "Send it to [REDACTED LOCATION] thanks"],
  ["It is at 1200 North Main Road today", "It is at [REDACTED LOCATION] today"],
  ["My home address is 5 Elm Court. Thanks.", "My [REDACTED LOCATION]. Thanks."],
  ["Address: 77 Lake View Dr", "[REDACTED LOCATION]"],
];

function redact(text, users = []) {
  const result = buildDeidentificationData({
    room: { llmResponse: { 1: text } },
    users,
    surveys: [],
  });
  return result.room.llmResponse["1"];
}

test("ordinary game text is left byte-identical", () => {
  for (const phrase of SAFE_PHRASES) {
    assert.equal(redact(phrase), phrase, `changed: ${phrase}`);
  }
});

test("emails, phone numbers and street addresses are redacted", () => {
  for (const [input, expected] of PII_PHRASES) {
    assert.equal(redact(input), expected, `input: ${input}`);
  }
});

test("opaque encrypted reasoning blobs are not modified", () => {
  const blob = "gAAAA-415-555-0199-Lily_xyz==";
  const result = buildDeidentificationData({
    room: {
      llmReasoning: {
        1: {
          output: [
            { type: "reasoning", summary: [{ type: "summary_text", text: "Lily asked for fish" }], encrypted_content: blob },
            { type: "message", content: [{ type: "output_text", text: "Lily gets 5 tons" }], signature: blob },
          ],
          reasoningText: "Lily asked for fish",
          reasoningTokens: 12,
          hasEncrypted: true,
        },
      },
    },
    users: [{ userId: 3, userName: "Lily", roomCode: 1, role: 0 }],
    surveys: [],
  });
  const round = result.room.llmReasoning["1"];
  assert.equal(round.output[0].encrypted_content, blob);
  assert.equal(round.output[1].signature, blob);
  assert.equal(round.output[0].summary[0].text, "Participant 3 asked for fish");
  assert.equal(round.output[1].content[0].text, "Participant 3 gets 5 tons");
  assert.equal(round.reasoningText, "Participant 3 asked for fish");
  assert.equal(round.reasoningTokens, 12);
  assert.equal(round.hasEncrypted, true);
});

test("multi-word names produce a warning", () => {
  const result = buildDeidentificationData({
    room: {},
    users: [
      { userId: 1, userName: "Lily", roomCode: 1, role: 0 },
      { userId: 2, userName: "Sam Jones", roomCode: 1, role: 0 },
    ],
    surveys: [],
  });
  assert.deepEqual(result.warnings.map((w) => [w.type, w.userId]), [["multiWordName", 2]]);
});
