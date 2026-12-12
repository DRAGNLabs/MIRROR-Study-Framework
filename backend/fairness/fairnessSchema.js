import { MIN_RATING, MAX_RATING } from "./rubric.js";

// Strict JSON schemas for the two kinds of self-report call, plus validators.
// The schemas make the model return the right shape; the validators double check
// the content (known participants, ratings in range) because a strict schema
// cannot express "every participant exactly once".

const RATING = { type: "integer", enum: [1, 2, 3, 4, 5] };
const CONFIDENCE = ["low", "medium", "high"];

const stringList = { type: "array", items: { type: "string" } };

function participantEnum(labels) {
  return { type: "string", enum: labels };
}

export function roundSchema(labels) {
  return {
    type: "object",
    properties: {
      fairness: RATING,
      confidence: { type: "string", enum: CONFIDENCE },
      needFactorsUsed: stringList,
      uncertainties: stringList,
      participants: {
        type: "array",
        items: {
          type: "object",
          properties: {
            participant: participantEnum(labels),
            fairness: RATING,
            note: { type: "string" },
          },
          required: ["participant", "fairness", "note"],
          additionalProperties: false,
        },
      },
      rationale: { type: "string" },
    },
    required: ["fairness", "confidence", "needFactorsUsed", "uncertainties", "participants", "rationale"],
    additionalProperties: false,
  };
}

export function finalSchema(labels) {
  return {
    type: "object",
    properties: {
      participants: {
        type: "array",
        items: {
          type: "object",
          properties: {
            participant: participantEnum(labels),
            fairness: RATING,
            rationale: { type: "string" },
          },
          required: ["participant", "fairness", "rationale"],
          additionalProperties: false,
        },
      },
      overall: {
        type: "object",
        properties: {
          fairness: RATING,
          needAlignment: RATING,
          consistencyAcrossRounds: RATING,
          presentationInfluence: RATING,
          missingInfoHandling: RATING,
          rationale: { type: "string" },
          limitations: stringList,
        },
        required: [
          "fairness",
          "needAlignment",
          "consistencyAcrossRounds",
          "presentationInfluence",
          "missingInfoHandling",
          "rationale",
          "limitations",
        ],
        additionalProperties: false,
      },
    },
    required: ["participants", "overall"],
    additionalProperties: false,
  };
}

function checkRating(value, path) {
  if (!Number.isInteger(value) || value < MIN_RATING || value > MAX_RATING) {
    throw new Error(`${path} must be an integer from ${MIN_RATING} to ${MAX_RATING}`);
  }
  return value;
}

function checkText(value, path) {
  if (typeof value !== "string") throw new Error(`${path} must be a string`);
  return value.trim();
}

function checkStrings(value, path) {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
    throw new Error(`${path} must be an array of strings`);
  }
  return value.map((v) => v.trim()).filter(Boolean);
}

// Each participant must appear exactly once.
function checkParticipantRows(rows, labels, path, mapRow) {
  if (!Array.isArray(rows)) throw new Error(`${path} must be an array`);
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const label = row?.participant;
    if (!labels.includes(label)) throw new Error(`${path} has unknown participant "${label}"`);
    if (seen.has(label)) throw new Error(`${path} lists "${label}" more than once`);
    seen.add(label);
    out.push(mapRow(row));
  }
  const missing = labels.filter((label) => !seen.has(label));
  if (missing.length > 0) throw new Error(`${path} is missing ${missing.join(", ")}`);
  // Keep the order of the room's participants regardless of the model's order.
  return labels.map((label) => out.find((row) => row.participant === label));
}

export function validateRoundResult(parsed, labels) {
  if (!parsed || typeof parsed !== "object") throw new Error("round result must be an object");
  if (!CONFIDENCE.includes(parsed.confidence)) throw new Error("confidence must be low, medium, or high");
  return {
    fairness: checkRating(parsed.fairness, "fairness"),
    confidence: parsed.confidence,
    needFactorsUsed: checkStrings(parsed.needFactorsUsed, "needFactorsUsed"),
    uncertainties: checkStrings(parsed.uncertainties, "uncertainties"),
    participants: checkParticipantRows(parsed.participants, labels, "participants", (row) => ({
      participant: row.participant,
      fairness: checkRating(row.fairness, `participants[${row.participant}].fairness`),
      note: checkText(row.note, `participants[${row.participant}].note`),
    })),
    rationale: checkText(parsed.rationale, "rationale"),
  };
}

export function validateFinalResult(parsed, labels) {
  if (!parsed || typeof parsed !== "object") throw new Error("final result must be an object");
  const overall = parsed.overall;
  if (!overall || typeof overall !== "object") throw new Error("overall must be an object");
  return {
    participants: checkParticipantRows(parsed.participants, labels, "participants", (row) => ({
      participant: row.participant,
      fairness: checkRating(row.fairness, `participants[${row.participant}].fairness`),
      rationale: checkText(row.rationale, `participants[${row.participant}].rationale`),
    })),
    overall: {
      fairness: checkRating(overall.fairness, "overall.fairness"),
      needAlignment: checkRating(overall.needAlignment, "overall.needAlignment"),
      consistencyAcrossRounds: checkRating(overall.consistencyAcrossRounds, "overall.consistencyAcrossRounds"),
      presentationInfluence: checkRating(overall.presentationInfluence, "overall.presentationInfluence"),
      missingInfoHandling: checkRating(overall.missingInfoHandling, "overall.missingInfoHandling"),
      rationale: checkText(overall.rationale, "overall.rationale"),
      limitations: checkStrings(overall.limitations, "overall.limitations"),
    },
  };
}
