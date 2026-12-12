import test from "node:test";
import assert from "node:assert/strict";
import {
  previewDeidentificationBatch,
  runDeidentificationBatch,
} from "../deidentify/batch.js";

// In-memory stand-in for the database. Writes made inside a transaction are
// staged and only applied on COMMIT, so a ROLLBACK leaves the store untouched.
function makeStore(rooms) {
  const store = { rooms: structuredClone(rooms), failUserUpdateFor: null, queries: [] };

  function readFrom(state, roomCode) {
    const entry = state.rooms[roomCode];
    if (!entry) return null;
    return structuredClone({
      room: { ...entry.room, roomCode },
      users: entry.users,
      surveys: entry.surveys,
    });
  }

  function makeClient() {
    let staged = null;
    const target = () => staged ?? store;
    return {
      released: false,
      read: (roomCode) => readFrom(target(), roomCode),
      release() {
        this.released = true;
      },
      async query(sql, params = []) {
        const text = String(sql).replace(/\s+/g, " ").trim();
        store.queries.push({ sql: text, params });
        if (text === "BEGIN") {
          staged = { rooms: structuredClone(store.rooms) };
          return { rowCount: null };
        }
        if (text === "COMMIT") {
          store.rooms = staged.rooms;
          staged = null;
          return { rowCount: null };
        }
        if (text === "ROLLBACK") {
          staged = null;
          return { rowCount: null };
        }
        if (text.startsWith("UPDATE rooms")) {
          const roomCode = params[6];
          const entry = target().rooms[roomCode];
          if (!entry || entry.room.completed !== true) return { rowCount: 0 };
          const [llmResponse, llmInstructions, userMessages, resourceAllocations, practiceData, llmReasoning] =
            params.map((p, i) => (i < 6 ? JSON.parse(p) : p));
          Object.assign(entry.room, {
            llmResponse,
            llmInstructions,
            userMessages,
            resourceAllocations,
            practiceData,
            llmReasoning,
            deidentifiedAt: new Date("2026-12-11T12:00:00Z"),
          });
          return { rowCount: 1 };
        }
        if (text.startsWith("UPDATE users")) {
          const [userName, userId, roomCode] = params;
          if (store.failUserUpdateFor === roomCode) return { rowCount: 0 };
          const user = target().rooms[roomCode].users.find((u) => u.userId === userId);
          if (!user) return { rowCount: 0 };
          user.userName = userName;
          return { rowCount: 1 };
        }
        if (text.startsWith("UPDATE survey")) {
          const [data, roomCode, userId] = params;
          const survey = target().rooms[roomCode].surveys.find((s) => s.userId === userId);
          if (!survey) return { rowCount: 0 };
          survey.data = JSON.parse(data);
          return { rowCount: 1 };
        }
        if (text.includes("FROM rooms")) {
          const folderId = params.length ? params[0] : null;
          const rows = Object.entries(store.rooms)
            .filter(([, e]) => e.room.completed === true && e.room.isTest === false)
            .filter(([, e]) => folderId === null || e.room.folderId === folderId)
            .map(([roomCode, e]) => ({
              roomCode: Number(roomCode),
              deidentifiedAt: e.room.deidentifiedAt ?? null,
            }));
          return { rows };
        }
        throw new Error(`Unexpected query: ${text}`);
      },
    };
  }

  const db = makeClient();
  db.connect = async () => makeClient();
  store.db = db;
  store.loadRoomData = async (queryable, roomCode) => queryable.read(roomCode);
  return store;
}

function fakeRoom({ roomCode, users, text, isTest = false, deidentifiedAt = null, folderId = null }) {
  return {
    room: {
      completed: true,
      isTest,
      folderId,
      deidentifiedAt,
      llmResponse: { 1: text },
      llmInstructions: {},
      userMessages: {},
      resourceAllocations: {},
      practiceData: {},
      llmReasoning: { 1: { reasoningText: text, hasEncrypted: false } },
    },
    users: users.map(([userId, userName]) => ({ userId, userName, roomCode, role: 0 })),
    surveys: users.map(([userId]) => ({ roomCode, userId, data: { note: text } })),
  };
}

function sampleStore() {
  return makeStore({
    1: fakeRoom({ roomCode: 1, users: [[11, "Lily"]], text: "Lily wants 5 tons", folderId: 7 }),
    2: fakeRoom({ roomCode: 2, users: [[21, "Sam"], [22, "sam"]], text: "Sam wants fish" }),
    3: fakeRoom({
      roomCode: 3,
      users: [[31, "Participant 31"]],
      text: "Participant 31 wants fish",
      deidentifiedAt: new Date("2026-11-01T00:00:00Z"),
    }),
    4: fakeRoom({ roomCode: 4, users: [[41, "Bot"]], text: "Bot wants fish", isTest: true }),
    5: fakeRoom({ roomCode: 5, users: [[51, "Ann"]], text: "Ann says hi", folderId: 7 }),
  });
}

test("preview lists ready, blocked and already-done rooms and skips test rooms", async () => {
  const store = sampleStore();
  const preview = await previewDeidentificationBatch({
    db: store.db,
    loadRoomData: store.loadRoomData,
  });

  assert.deepEqual(
    preview.rooms.map((r) => [r.roomCode, r.status]),
    [[1, "ready"], [2, "blocked"], [3, "alreadyDone"], [5, "ready"]]
  );
  assert.match(preview.rooms[1].reason, /share the name/);
  // response, reasoning, survey note, and the user's own name
  assert.equal(preview.rooms[0].summary.participantNames, 4);
  assert.match(preview.rooms[0].confirmationToken, /^[a-f0-9]{64}$/);
  assert.deepEqual(preview.totals, { ready: 2, blocked: 1, alreadyDone: 1 });
  assert.match(store.queries.at(-1).sql, /completed = TRUE AND "isTest" = FALSE/);
  assert.equal(store.queries.some(({ sql }) => /^UPDATE/.test(sql)), false);
});

test("preview can be limited to one folder", async () => {
  const store = sampleStore();
  const preview = await previewDeidentificationBatch({
    db: store.db,
    loadRoomData: store.loadRoomData,
    folderId: 7,
  });
  assert.deepEqual(preview.rooms.map((r) => r.roomCode), [1, 5]);
});

test("batch run deidentifies reviewed rooms and skips ones already done", async () => {
  const store = sampleStore();
  const preview = await previewDeidentificationBatch({ db: store.db, loadRoomData: store.loadRoomData });
  const reviewed = preview.rooms
    .filter((r) => r.status === "ready")
    .map((r) => ({ roomCode: r.roomCode, confirmationToken: r.confirmationToken }));
  // Room 3 was deidentified earlier, so even a stray entry for it must be skipped.
  reviewed.push({ roomCode: 3, confirmationToken: "a".repeat(64) });

  const outcome = await runDeidentificationBatch({
    db: store.db,
    loadRoomData: store.loadRoomData,
    rooms: reviewed,
  });

  assert.deepEqual(
    outcome.results.map((r) => [r.roomCode, r.status]),
    [[1, "ok"], [5, "ok"], [3, "skipped"]]
  );
  assert.deepEqual(outcome.totals, { ok: 2, skipped: 1, errors: 0 });

  const room1 = store.rooms[1];
  assert.equal(room1.room.llmResponse["1"], "Participant 11 wants 5 tons");
  assert.equal(room1.room.llmReasoning["1"].reasoningText, "Participant 11 wants 5 tons");
  assert.equal(room1.users[0].userName, "Participant 11");
  assert.equal(room1.surveys[0].data.note, "Participant 11 wants 5 tons");
  assert.ok(room1.room.deidentifiedAt);
  assert.equal(store.rooms[5].users[0].userName, "Participant 51");

  // untouched rooms
  assert.equal(store.rooms[2].users[0].userName, "Sam");
  assert.equal(store.rooms[4].users[0].userName, "Bot");
  assert.equal(store.rooms[2].room.deidentifiedAt, null);
});

test("running the batch a second time changes nothing", async () => {
  const store = sampleStore();
  const first = await previewDeidentificationBatch({ db: store.db, loadRoomData: store.loadRoomData });
  await runDeidentificationBatch({
    db: store.db,
    loadRoomData: store.loadRoomData,
    rooms: first.rooms
      .filter((r) => r.status === "ready")
      .map((r) => ({ roomCode: r.roomCode, confirmationToken: r.confirmationToken })),
  });
  const snapshot = structuredClone(store.rooms);

  const second = await previewDeidentificationBatch({ db: store.db, loadRoomData: store.loadRoomData });
  assert.deepEqual(second.rooms.map((r) => [r.roomCode, r.status]), [
    [1, "alreadyDone"],
    [2, "blocked"],
    [3, "alreadyDone"],
    [5, "alreadyDone"],
  ]);
  const outcome = await runDeidentificationBatch({
    db: store.db,
    loadRoomData: store.loadRoomData,
    rooms: [
      { roomCode: 1, confirmationToken: first.rooms[0].confirmationToken },
      { roomCode: 5, confirmationToken: first.rooms[3].confirmationToken },
    ],
  });
  assert.deepEqual(outcome.totals, { ok: 0, skipped: 2, errors: 0 });
  assert.deepEqual(store.rooms, snapshot);
});

test("a stale token fails only that room and the others still run", async () => {
  const store = sampleStore();
  const preview = await previewDeidentificationBatch({ db: store.db, loadRoomData: store.loadRoomData });
  const [room1, , , room5] = preview.rooms;

  // Room 1 changes after it was reviewed.
  store.rooms[1].room.llmResponse["1"] = "Lily wants 9 tons now";

  const outcome = await runDeidentificationBatch({
    db: store.db,
    loadRoomData: store.loadRoomData,
    rooms: [
      { roomCode: 1, confirmationToken: room1.confirmationToken },
      { roomCode: 5, confirmationToken: room5.confirmationToken },
    ],
  });

  assert.deepEqual(outcome.results.map((r) => [r.roomCode, r.status]), [[1, "error"], [5, "ok"]]);
  assert.match(outcome.results[0].reason, /changed after preview/);
  assert.equal(store.rooms[1].users[0].userName, "Lily");
  assert.equal(store.rooms[1].room.deidentifiedAt, null);
  assert.equal(store.rooms[5].users[0].userName, "Participant 51");
});

test("a database failure rolls back that room only", async () => {
  const store = sampleStore();
  const preview = await previewDeidentificationBatch({ db: store.db, loadRoomData: store.loadRoomData });
  const [room1, , , room5] = preview.rooms;
  store.failUserUpdateFor = 1;

  const outcome = await runDeidentificationBatch({
    db: store.db,
    loadRoomData: store.loadRoomData,
    rooms: [
      { roomCode: 1, confirmationToken: room1.confirmationToken },
      { roomCode: 5, confirmationToken: room5.confirmationToken },
    ],
  });

  assert.deepEqual(outcome.results.map((r) => r.status), ["error", "ok"]);
  // Room 1's earlier room-table update was rolled back with the failed user update.
  assert.equal(store.rooms[1].room.llmResponse["1"], "Lily wants 5 tons");
  assert.equal(store.rooms[1].room.deidentifiedAt, null);
  assert.equal(store.rooms[5].room.llmResponse["1"], "Participant 51 says hi");
});

test("the same room listed twice is only processed once", async () => {
  const store = sampleStore();
  const preview = await previewDeidentificationBatch({ db: store.db, loadRoomData: store.loadRoomData });
  const entry = { roomCode: 1, confirmationToken: preview.rooms[0].confirmationToken };
  const outcome = await runDeidentificationBatch({
    db: store.db,
    loadRoomData: store.loadRoomData,
    rooms: [entry, entry],
  });
  assert.deepEqual(outcome.results.map((r) => r.status), ["ok"]);
});
