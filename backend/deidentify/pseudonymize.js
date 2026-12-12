export class DuplicateParticipantNameError extends Error {
  constructor(name) {
    super(`Two participants in this room share the name "${name}"`);
    this.name = "DuplicateParticipantNameError";
  }
}

export class RedactionCollisionError extends Error {
  constructor(key) {
    super(`Redacting object keys would overwrite the key "${key}"`);
    this.name = "RedactionCollisionError";
  }
}

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
// Phone numbers are deliberately strict so plain number lists in the game
// text (for example "100 150 200 tons") are never mistaken for one. Accepted:
//   +<country> numbers (any grouping, 8 to 15 digits in total)
//   (415) 555-2671 style numbers with a parenthesized area code
//   415-555-2671 or 415.555.2671 (the same separator used twice)
const PHONE_PATTERN = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}])\+(?=(?:[\s().-]{0,2}\d){8,15}(?!\d))\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?\d{1,4}(?:[\s.-]?\d{2,4}){1,3}(?!\d)`,
    String.raw`(?<![\p{L}\p{N}])\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)`,
    String.raw`(?<![\p{L}\p{N}])\d{3}([.-])\d{3}\1\d{4}(?!\d)`,
  ].join("|"),
  "gu"
);

// Locations are also deliberately strict:
//  - "home address" / "street address" labels (with ":", "=" or "is") and bare
//    "address" / "location" labels (with ":" or "=" only, so ordinary prose
//    like "the location is the north bay" is left alone). The redaction runs to
//    the end of the sentence, line, or semicolon, capped at 120 characters.
//  - street addresses: a house number, 1 to 4 capitalized (or ordinal) words,
//    then a capitalized street suffix, e.g. "44 Pine Street" or "9 5th Ave.".
//    Lowercase phrases such as "10 fish on the way" never match.
const LABEL_END =
  String.raw`(?=(?<!\b(?:St|Ave|Rd|Blvd|Dr|Ln|Ct|Apt|Ste|Pl|Hwy))[.!?](?:\s|$)|;|\n|$)`;
const LOCATION_PATTERNS = [
  new RegExp(String.raw`\b(?:street address|home address)\s*(?::|=|\bis\b)\s*[^;\n]{1,120}?${LABEL_END}`, "giu"),
  new RegExp(String.raw`\b(?:address|location)\s*(?::|=)\s*[^;\n]{1,120}?${LABEL_END}`, "giu"),
  new RegExp(
    String.raw`(?<![\p{L}\p{N}])\d{1,6}\s+(?:(?:\p{Lu}[\p{L}'.#-]*|\d+(?:st|nd|rd|th))\s+){1,4}(?:(?:Street|Avenue|Road|Boulevard|Lane|Drive|Court|Way|Place|Highway|Circle)|(?:St|Ave|Rd|Blvd|Ln|Dr|Ct|Pl|Hwy|Cir)\.?)(?![\p{L}\p{N}])`,
    "gu"
  ),
];

// Values stored under these keys inside llmReasoning are opaque model blobs
// (encrypted reasoning, signatures). Pattern matching them could corrupt them
// without removing anything readable, so they are left untouched.
const OPAQUE_KEYS = new Set(["encrypted_content", "signature"]);

function foldedName(userName) {
  return String(userName ?? "").trim().toLowerCase();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function setOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function mapRedactedStrings(value, redactText, opaqueKeys = null) {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) {
    return value.map((item) => mapRedactedStrings(item, redactText, opaqueKeys));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, nested] of Object.entries(value)) {
      const redactedKey = redactText(key);
      if (Object.hasOwn(out, redactedKey)) {
        throw new RedactionCollisionError(redactedKey);
      }
      const keepAsIs = opaqueKeys?.has(key) && typeof nested === "string";
      setOwn(
        out,
        redactedKey,
        keepAsIs ? nested : mapRedactedStrings(nested, redactText, opaqueKeys)
      );
    }
    return out;
  }
  return value;
}

function replacePattern(text, pattern, replacement, categoryCounts, category) {
  pattern.lastIndex = 0;
  return text.replace(pattern, () => {
    categoryCounts[category] += 1;
    return replacement;
  });
}

function buildDeidentificationTransform(users, categoryCounts) {
  const participantLabelByFoldedName = new Map();

  for (const user of users) {
    const folded = foldedName(user.userName);
    if (!folded) continue;
    if (participantLabelByFoldedName.has(folded)) {
      throw new DuplicateParticipantNameError(String(user.userName).trim());
    }
    participantLabelByFoldedName.set(folded, `Participant ${user.userId}`);
  }

  const names = [...participantLabelByFoldedName.keys()].sort((a, b) => b.length - a.length);
  const participantPattern = names.length
    ? new RegExp(
        `(?<![\\p{L}\\p{N}])(?:${names.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}])`,
        "giu"
      )
    : null;

  function redactText(value) {
    let redacted = replacePattern(value, EMAIL_PATTERN, "[REDACTED EMAIL]", categoryCounts, "emails");
    redacted = replacePattern(redacted, PHONE_PATTERN, "[REDACTED PHONE]", categoryCounts, "phoneNumbers");
    for (const pattern of LOCATION_PATTERNS) {
      redacted = replacePattern(redacted, pattern, "[REDACTED LOCATION]", categoryCounts, "locations");
    }

    if (participantPattern) {
      participantPattern.lastIndex = 0;
      redacted = redacted.replace(participantPattern, (matched) => {
        categoryCounts.participantNames += 1;
        return participantLabelByFoldedName.get(matched.toLowerCase()) ?? matched;
      });
    }

    return redacted;
  }

  return { redactText };
}

export function buildDeidentificationData({ room, users, surveys }) {
  const sourceRoom = room ?? {};
  const sourceUsers = users ?? [];
  const sourceSurveys = surveys ?? [];
  const categoryCounts = {
    participantNames: 0,
    emails: 0,
    phoneNumbers: 0,
    locations: 0,
  };
  const { redactText } = buildDeidentificationTransform(sourceUsers, categoryCounts);
  const redactedRoom = structuredClone(sourceRoom);

  for (const key of [
    "llmResponse",
    "llmInstructions",
    "userMessages",
    "resourceAllocations",
    "practiceData",
    "llmReasoning",
  ]) {
    if (Object.hasOwn(redactedRoom, key)) {
      redactedRoom[key] = mapRedactedStrings(
        redactedRoom[key],
        redactText,
        key === "llmReasoning" ? OPAQUE_KEYS : null
      );
    }
  }

  // Only the full user name is matched. If someone registered with several
  // words, the model may have used just one of them, which is not replaced.
  const warnings = sourceUsers
    .filter((user) => /\s/.test(String(user.userName ?? "").trim()))
    .map((user) => ({
      type: "multiWordName",
      userId: user.userId,
      message: `User ${user.userId} has a multi-word name; first or last names used on their own are not replaced.`,
    }));

  const redactedUsers = sourceUsers.map((user) => {
    return {
      ...mapRedactedStrings(structuredClone(user), redactText),
      userName: `Participant ${user.userId}`,
    };
  });
  const redactedSurveys = sourceSurveys.map((survey) =>
    mapRedactedStrings(structuredClone(survey), redactText)
  );

  return {
    room: redactedRoom,
    users: redactedUsers,
    surveys: redactedSurveys,
    warnings,
    summary: {
      participants: redactedUsers.length,
      ...categoryCounts,
    },
  };
}
