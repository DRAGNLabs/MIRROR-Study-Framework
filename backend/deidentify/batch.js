import {
  deidentificationPreviewToken,
  persistRoomDeidentification,
  CompletedRoomNotFoundError,
  DeidentificationPreviewChangedError,
  RoomAlreadyDeidentifiedError,
} from "./deidentifyRoom.js";
import {
  buildDeidentificationData,
  DuplicateParticipantNameError,
  RedactionCollisionError,
} from "./pseudonymize.js";

// Turns an error from the redaction code into a short message for the admin.
export function describeDeidentificationError(err) {
  if (err instanceof DuplicateParticipantNameError) return err.message;
  if (err instanceof RedactionCollisionError) {
    return "Data could not be safely redacted because transformed keys would collide.";
  }
  if (err instanceof CompletedRoomNotFoundError) return err.message;
  if (err instanceof DeidentificationPreviewChangedError) return err.message;
  if (err instanceof RoomAlreadyDeidentifiedError) return err.message;
  return "Unexpected error while deidentifying this room.";
}

// Lists the completed, non-test rooms a batch would cover (optionally one folder).
async function listBatchCandidates(queryable, folderId) {
  const params = [];
  let folderFilter = "";
  if (folderId !== null && folderId !== undefined) {
    params.push(folderId);
    folderFilter = ` AND "folderId" = $1`;
  }
  const result = await queryable.query(
    `SELECT "roomCode", "deidentifiedAt"
     FROM rooms
     WHERE completed = TRUE AND "isTest" = FALSE${folderFilter}
     ORDER BY "createdAt", "roomCode"`,
    params
  );
  return result.rows;
}

// Builds a per-room preview for every pending room. Nothing is written.
// Rooms that cannot be redacted safely are reported as blocked instead of
// failing the whole preview.
export async function previewDeidentificationBatch({ db, loadRoomData, folderId = null }) {
  const candidates = await listBatchCandidates(db, folderId);
  const rooms = [];

  for (const { roomCode, deidentifiedAt } of candidates) {
    if (deidentifiedAt) {
      rooms.push({ roomCode, status: "alreadyDone", deidentifiedAt });
      continue;
    }
    try {
      const data = await loadRoomData(db, roomCode);
      if (!data) {
        rooms.push({ roomCode, status: "blocked", reason: "Completed room not found" });
        continue;
      }
      const redacted = buildDeidentificationData(data);
      rooms.push({
        roomCode,
        status: "ready",
        summary: redacted.summary,
        warnings: redacted.warnings,
        confirmationToken: deidentificationPreviewToken(redacted),
      });
    } catch (err) {
      if (
        !(err instanceof DuplicateParticipantNameError) &&
        !(err instanceof RedactionCollisionError)
      ) {
        console.error(`Batch deidentification preview failed for room ${roomCode}:`, err);
      }
      rooms.push({ roomCode, status: "blocked", reason: describeDeidentificationError(err) });
    }
  }

  return {
    rooms,
    totals: {
      ready: rooms.filter((r) => r.status === "ready").length,
      blocked: rooms.filter((r) => r.status === "blocked").length,
      alreadyDone: rooms.filter((r) => r.status === "alreadyDone").length,
    },
  };
}

// Deidentifies each reviewed room in its own transaction. A room that fails or
// has changed since the preview is reported and does not affect the others.
// Rooms that already have deidentifiedAt are skipped.
export async function runDeidentificationBatch({ db, loadRoomData, rooms }) {
  const results = [];
  const seen = new Set();

  for (const entry of rooms) {
    const roomCode = entry.roomCode;
    if (seen.has(roomCode)) continue;
    seen.add(roomCode);

    let client;
    try {
      client = await db.connect();
      const summary = await persistRoomDeidentification(
        client,
        roomCode,
        loadRoomData,
        entry.confirmationToken,
        { skipIfAlreadyDone: true }
      );
      results.push({ roomCode, status: "ok", summary });
    } catch (err) {
      if (err instanceof RoomAlreadyDeidentifiedError) {
        results.push({ roomCode, status: "skipped", reason: err.message });
      } else {
        if (describeDeidentificationError(err).startsWith("Unexpected")) {
          console.error(`Batch deidentification failed for room ${roomCode}:`, err);
        }
        results.push({ roomCode, status: "error", reason: describeDeidentificationError(err) });
      }
    } finally {
      client?.release();
    }
  }

  return {
    results,
    totals: {
      ok: results.filter((r) => r.status === "ok").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      errors: results.filter((r) => r.status === "error").length,
    },
  };
}
