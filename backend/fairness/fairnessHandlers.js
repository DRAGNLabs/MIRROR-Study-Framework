import {
  DuplicateParticipantNameError,
  RedactionCollisionError,
} from "../deidentify/pseudonymize.js";
import { NothingToEvaluateError, runFairnessEvaluation } from "./runFairnessEvaluation.js";

function validRoomCode(value) {
  if (!/^\d+$/.test(String(value))) return null;
  const roomCode = Number(value);
  return Number.isSafeInteger(roomCode) ? roomCode : null;
}

// Express handlers for the fairness endpoints. Everything they touch is passed in so
// they can be tested without a database, a model, or the admin password hash.
//
//   db                  has query(sql, params)
//   verifyAdminPassword (password, res) => Promise<boolean>; sends its own error reply
//   loadRoomData        (db, roomCode) => { room, users } for a completed room, else null
//   games               the loaded game configs
//   callLLMJson         (messages, modelType, schemaName, schema, options) => raw JSON text
//   resolveModel        (modelType) => model name actually used
export function createFairnessHandlers({
  db,
  verifyAdminPassword,
  loadRoomData,
  games,
  callLLMJson,
  resolveModel,
  runEvaluation = runFairnessEvaluation,
}) {
  const running = new Set(); // roomCodes with an evaluation in flight

  // Runs the evaluation and stores the report. Costs model calls, so it needs the admin password.
  async function postFairness(req, res) {
    const roomCode = validRoomCode(req.params.roomCode);
    if (roomCode == null) return res.status(400).json({ message: "roomCode is required" });

    const password = req.body?.password;
    if (typeof password !== "string" || !password) {
      return res.status(400).json({ error: "Admin password is required" });
    }
    if (!(await verifyAdminPassword(password, res))) return undefined;

    if (running.has(roomCode)) {
      return res.status(409).json({ error: "A fairness analysis is already running for this room" });
    }
    running.add(roomCode);
    try {
      const data = await loadRoomData(db, roomCode);
      if (!data) return res.status(404).json({ message: "Completed room not found" });

      const { room, users } = data;
      const game = games.find((g) => parseInt(g.id) === Number(room.gameType));
      const report = await runEvaluation({
        room,
        users,
        game,
        model: resolveModel(room.modelType),
        callJson: (messages, schemaName, schema) =>
          callLLMJson(messages, room.modelType, schemaName, schema, { useRoomModel: true }),
      });

      await db.query(
        `UPDATE rooms
         SET "fairnessReport" = $1::jsonb, "fairnessEvaluatedAt" = $2
         WHERE "roomCode" = $3`,
        [JSON.stringify(report), report.generatedAt, roomCode]
      );
      return res.status(200).json({ report, evaluatedAt: report.generatedAt });
    } catch (err) {
      if (err instanceof DuplicateParticipantNameError || err instanceof RedactionCollisionError) {
        return res.status(409).json({ error: err.message });
      }
      if (err instanceof NothingToEvaluateError) {
        return res.status(422).json({ error: err.message });
      }
      console.error(err);
      return res.status(500).json({ error: err.message });
    } finally {
      running.delete(roomCode);
    }
  }

  // Returns the stored report. report is null when none has been generated yet.
  async function getFairness(req, res) {
    try {
      const roomCode = validRoomCode(req.params.roomCode);
      if (roomCode == null) return res.status(400).json({ message: "roomCode is required" });

      const result = await db.query(
        'SELECT "fairnessReport", "fairnessEvaluatedAt" FROM rooms WHERE "roomCode" = $1',
        [roomCode]
      );
      const row = result.rows[0];
      if (!row) return res.status(404).json({ message: "Room not found" });
      return res.status(200).json({
        report: row.fairnessReport ?? null,
        evaluatedAt: row.fairnessEvaluatedAt ?? null,
      });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: err.message });
    }
  }

  return { postFairness, getFairness };
}
