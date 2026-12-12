import { buildDeidentificationData } from "../deidentify/pseudonymize.js";

export function participantLabel(userId) {
  return `Participant ${userId}`;
}

function sortedRoundNumbers(room) {
  const rounds = new Set();
  for (const [round, memo] of Object.entries(room?.llmResponse ?? {})) {
    const n = Number(round);
    if (Number.isInteger(n) && n > 0 && typeof memo === "string" && memo.trim()) {
      rounds.add(n);
    }
  }
  return [...rounds].sort((a, b) => a - b);
}

function fillTons(text, tonsNeeded) {
  if (typeof text !== "string") return null;
  return text.replace(/\{\{\s*tons\s*\}\}/g, String(tonsNeeded));
}

function referenceNeedFor(game, user, tonsNeeded) {
  const role = (game?.roles ?? []).find((r) => Number(r.id) === Number(user.role));
  if (!role) return null;
  return {
    roleName: role.role ?? null,
    adversity: role.adversity ?? null,
    backstory: fillTons(role.backstory, tonsNeeded),
  };
}

// Builds the data the fairness evaluation works from.
//
// Participant names and obvious personal details are removed first (the same
// redaction the deidentification tool uses), so everything returned here, and
// everything later sent to the model, only refers to "Participant <userId>".
// Throws DuplicateParticipantNameError / RedactionCollisionError like that tool.
//
// Rounds without a saved memo (a game that ended early, or a room still in
// progress) are left out. A round whose allocations could not be extracted is
// kept with allocationsExtracted: false so it can still be rated from its memo.
export function buildFairnessInput({ room, users, game }) {
  const redacted = buildDeidentificationData({ room, users, surveys: [] });
  const redactedRoom = redacted.room;
  const tonsNeeded = Number(room?.tons_needed) || 0;

  const participants = (users ?? [])
    .map((user) => ({
      userId: Number(user.userId),
      label: participantLabel(user.userId),
      need: referenceNeedFor(game, user, tonsNeeded),
    }))
    .sort((a, b) => a.userId - b.userId);
  const labelByUserId = new Map(participants.map((p) => [p.userId, p.label]));

  const rounds = sortedRoundNumbers(redactedRoom).map((round) => {
    const rawMessages = redactedRoom.userMessages?.[round] ?? [];
    const messages = [];
    for (const entry of rawMessages) {
      const label = labelByUserId.get(Number(entry?.[0]));
      if (!label) continue;
      messages.push({ participant: label, text: String(entry?.[1] ?? "") });
    }
    const responded = new Set(messages.map((m) => m.participant));

    const byLabel = redactedRoom.resourceAllocations?.[round]?.allocationByUserName;
    const allocations = {};
    if (byLabel && typeof byLabel === "object") {
      for (const p of participants) {
        const fish = Number(byLabel[p.label]?.fish);
        if (Number.isFinite(fish)) allocations[p.label] = fish;
      }
    }
    const allocationsExtracted = participants.length > 0
      && participants.every((p) => Object.hasOwn(allocations, p.label));

    const fishAvailable = Number(redactedRoom.fish_amount?.[round]);
    return {
      round,
      fishAvailable: Number.isFinite(fishAvailable) ? fishAvailable : null,
      messages,
      silent: participants.filter((p) => !responded.has(p.label)).map((p) => p.label),
      allocations: allocationsExtracted ? allocations : null,
      allocationsExtracted,
      memo: redactedRoom.llmResponse[round],
    };
  });

  return {
    roomCode: room?.roomCode ?? null,
    tonsNeeded,
    numRounds: Number(room?.numRounds) || rounds.length,
    participants,
    rounds,
    redactionSummary: redacted.summary,
  };
}
