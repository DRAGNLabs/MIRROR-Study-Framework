// These tests run the real routes against a real Postgres and read the tables
// back to prove the database itself changed. They are skipped unless
// TEST_DATABASE_URL is set. Run them with `npm run test:db` (needs Docker).
// WARNING: they empty the rooms, users, survey and room_folders tables.
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import express from "express";

const databaseUrl = process.env.TEST_DATABASE_URL;
const skip = databaseUrl ? false : "TEST_DATABASE_URL is not set (use npm run test:db)";
const ADMIN_PASSWORD = "correct horse";

let pool;
let server;
let baseUrl;

before(async () => {
  if (skip) return;
  const url = new URL(databaseUrl);
  process.env.PGHOST = "localhost"; // db.js turns SSL off for localhost
  process.env.PGPORT = url.port || "5432";
  process.env.PGDATABASE = url.pathname.slice(1);
  process.env.PGUSER = decodeURIComponent(url.username);
  process.env.PGPASSWORD = decodeURIComponent(url.password);
  process.env.ADMIN_PASSWORD_HASH = bcrypt.hashSync(ADMIN_PASSWORD, 4);
  process.env.OPEN_ROUTER_API_KEY ??= "test-key";

  pool = (await import("../../db.js")).default;
  await (await import("../../initDB.js")).dbReady;

  const app = express();
  app.use(express.json({ limit: "25mb" }));
  app.use("/api/users", (await import("../../routes/userRouter.js")).default);
  app.use("/api/rooms", (await import("../../routes/roomsRouter.js")).default);
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  if (skip) return;
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

beforeEach(async () => {
  if (skip) return;
  await pool.query("DROP TRIGGER IF EXISTS fail_survey_update ON survey");
  await pool.query(
    "TRUNCATE rooms, users, survey, room_folders RESTART IDENTITY CASCADE"
  );
});

// ---------- helpers ----------

async function api(method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

// Inserts a completed room with users and surveys directly into the tables.
async function seedRoom({ roomCode, names, isTest = false, folderId = null, completed = true, tag = "" }) {
  const userIds = [];
  for (const name of names) {
    const result = await pool.query(
      `INSERT INTO users ("userName", "roomCode") VALUES ($1, $2) RETURNING "userId"`,
      [name, roomCode]
    );
    userIds.push(result.rows[0].userId);
  }
  const [first, second = first] = names;
  const llmResponse = { 1: `${first} gets 10 tons${tag}. ${second} gets 5. Contact ${first.toLowerCase()}@example.com.` };
  const llmInstructions = { 1: `Round 1 for ${first} and ${second}` };
  const userMessages = { 1: [[userIds[0], `I am ${first}, please talk to ${second}`]] };
  const allocations = {
    1: {
      allocationByUserName: Object.fromEntries(names.map((name, i) => [name, { fish: 10 - i, round: 1 }])),
      assistantMessage: `${first} receives 10 tons.`,
    },
  };
  const practiceData = { response: `${first} practiced`, allocations: { [first]: { fish: 1 } } };
  const llmReasoning = { 1: { reasoningText: `${first} asked first`, reasoningTokens: 7, hasEncrypted: false } };
  await pool.query(
    `INSERT INTO rooms ("roomCode", "gameType", "numRounds", "usersNeeded", completed, "isTest", "folderId",
       "userIds", "llmResponse", "llmInstructions", "userMessages", "resourceAllocations", "practiceData", "llmReasoning")
     VALUES ($1, 1, 1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [roomCode, names.length, completed, isTest, folderId, JSON.stringify(userIds),
     JSON.stringify(llmResponse), JSON.stringify(llmInstructions), JSON.stringify(userMessages),
     JSON.stringify(allocations), JSON.stringify(practiceData), JSON.stringify(llmReasoning)]
  );
  for (const [i, userId] of userIds.entries()) {
    await pool.query(
      `INSERT INTO survey ("roomCode", "userId", data) VALUES ($1, $2, $3)`,
      [roomCode, userId, JSON.stringify({ answers: { note: `I worked with ${names[(i + 1) % names.length]}` }, rating: 4 })]
    );
  }
  return userIds;
}

// Everything stored for one room as one lowercase string.
async function dumpRoom(roomCode) {
  const room = await pool.query(`SELECT to_jsonb(r) - 'createdAt' - 'deidentifiedAt' AS v FROM rooms r WHERE "roomCode" = $1`, [roomCode]);
  const users = await pool.query(`SELECT to_jsonb(u) AS v FROM users u WHERE "roomCode" = $1 ORDER BY "userId"`, [roomCode]);
  const surveys = await pool.query(`SELECT to_jsonb(s) AS v FROM survey s WHERE "roomCode" = $1 ORDER BY "userId"`, [roomCode]);
  return JSON.stringify([room.rows, users.rows, surveys.rows]);
}

function mentions(text, name) {
  return new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

async function deidentify(roomCode) {
  const preview = await api("GET", `/rooms/${roomCode}/deidentification-preview`);
  assert.equal(preview.status, 200);
  return api("POST", `/rooms/${roomCode}/deidentify`, {
    password: ADMIN_PASSWORD,
    confirmationToken: preview.body.confirmationToken,
  });
}

// ---------- single room ----------

test("deidentifying a room changes the users, survey and rooms tables", { skip }, async () => {
  const [lilyId, samId] = await seedRoom({ roomCode: 100, names: ["Lily", "Sam"] });
  const before = await dumpRoom(100);
  assert.ok(mentions(before, "Lily") && mentions(before, "Sam"));

  const result = await deidentify(100);
  assert.equal(result.status, 200);

  const users = await pool.query(`SELECT "userId", "userName" FROM users WHERE "roomCode" = 100 ORDER BY "userId"`);
  assert.deepEqual(users.rows, [
    { userId: lilyId, userName: `Participant ${lilyId}` },
    { userId: samId, userName: `Participant ${samId}` },
  ]);

  const room = (await pool.query(`SELECT * FROM rooms WHERE "roomCode" = 100`)).rows[0];
  assert.ok(room.deidentifiedAt instanceof Date);
  assert.equal(room.llmResponse["1"], `Participant ${lilyId} gets 10 tons. Participant ${samId} gets 5. Contact [REDACTED EMAIL].`);
  assert.equal(room.llmInstructions["1"], `Round 1 for Participant ${lilyId} and Participant ${samId}`);
  assert.deepEqual(room.userMessages["1"], [[lilyId, `I am Participant ${lilyId}, please talk to Participant ${samId}`]]);
  assert.deepEqual(Object.keys(room.resourceAllocations["1"].allocationByUserName), [`Participant ${lilyId}`, `Participant ${samId}`]);
  assert.equal(room.resourceAllocations["1"].assistantMessage, `Participant ${lilyId} receives 10 tons.`);
  assert.equal(room.practiceData.response, `Participant ${lilyId} practiced`);
  assert.deepEqual(Object.keys(room.practiceData.allocations), [`Participant ${lilyId}`]);
  assert.equal(room.llmReasoning["1"].reasoningText, `Participant ${lilyId} asked first`);
  assert.equal(room.llmReasoning["1"].reasoningTokens, 7);

  const surveys = (await pool.query(`SELECT "userId", data FROM survey WHERE "roomCode" = 100 ORDER BY "userId"`)).rows;
  assert.equal(surveys[0].data.answers.note, `I worked with Participant ${samId}`);
  assert.equal(surveys[1].data.answers.note, `I worked with Participant ${lilyId}`);
  assert.equal(surveys[0].data.rating, 4);

  // Nothing anywhere in the three tables still mentions a real name or email.
  const after = await dumpRoom(100);
  assert.equal(mentions(after, "Lily"), false);
  assert.equal(mentions(after, "Sam"), false);
  assert.equal(after.includes("@example.com"), false);
});

test("deidentifying one room leaves another room with the same name alone", { skip }, async () => {
  await seedRoom({ roomCode: 100, names: ["Lily"] });
  await seedRoom({ roomCode: 200, names: ["Lily"] });
  const otherBefore = await dumpRoom(200);

  assert.equal((await deidentify(100)).status, 200);

  assert.equal(await dumpRoom(200), otherBefore);
  const deidentifiedAt = await pool.query(`SELECT "roomCode", "deidentifiedAt" FROM rooms ORDER BY "roomCode"`);
  assert.ok(deidentifiedAt.rows[0].deidentifiedAt);
  assert.equal(deidentifiedAt.rows[1].deidentifiedAt, null);
});

test("a wrong password changes nothing", { skip }, async () => {
  await seedRoom({ roomCode: 100, names: ["Lily"] });
  const before = await dumpRoom(100);
  const preview = await api("GET", "/rooms/100/deidentification-preview");

  const result = await api("POST", "/rooms/100/deidentify", {
    password: "wrong",
    confirmationToken: preview.body.confirmationToken,
  });

  assert.equal(result.status, 401);
  assert.equal(await dumpRoom(100), before);
});

test("a room that changed after the preview is rejected and left unchanged", { skip }, async () => {
  await seedRoom({ roomCode: 100, names: ["Lily"] });
  const preview = await api("GET", "/rooms/100/deidentification-preview");
  await pool.query(`UPDATE rooms SET "llmResponse" = '{"1": "Lily changed her mind"}' WHERE "roomCode" = 100`);
  const before = await dumpRoom(100);

  const result = await api("POST", "/rooms/100/deidentify", {
    password: ADMIN_PASSWORD,
    confirmationToken: preview.body.confirmationToken,
  });

  assert.equal(result.status, 409);
  assert.equal(await dumpRoom(100), before);
});

test("a room that is not completed cannot be deidentified", { skip }, async () => {
  await seedRoom({ roomCode: 100, names: ["Lily"], completed: false });
  const before = await dumpRoom(100);
  const preview = await api("GET", "/rooms/100/deidentification-preview");
  assert.equal(preview.status, 404);
  assert.equal(await dumpRoom(100), before);
});

test("a failure part way through rolls every table back", { skip }, async () => {
  await seedRoom({ roomCode: 100, names: ["Lily", "Sam"] });
  const before = await dumpRoom(100);
  const preview = await api("GET", "/rooms/100/deidentification-preview");

  await pool.query(`
    CREATE OR REPLACE FUNCTION fail_survey_update() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'simulated failure'; END;
    $$ LANGUAGE plpgsql`);
  await pool.query(`CREATE TRIGGER fail_survey_update BEFORE UPDATE ON survey FOR EACH ROW EXECUTE FUNCTION fail_survey_update()`);

  const originalError = console.error;
  console.error = () => {};
  let result;
  try {
    result = await api("POST", "/rooms/100/deidentify", {
      password: ADMIN_PASSWORD,
      confirmationToken: preview.body.confirmationToken,
    });
  } finally {
    console.error = originalError;
  }

  assert.equal(result.status, 500);
  // rooms and users were updated before the survey failed; none of it may remain
  assert.equal(await dumpRoom(100), before);
  const stamp = await pool.query(`SELECT "deidentifiedAt" FROM rooms WHERE "roomCode" = 100`);
  assert.equal(stamp.rows[0].deidentifiedAt, null);
});

test("running a room a second time leaves the tables as they were", { skip }, async () => {
  await seedRoom({ roomCode: 100, names: ["Lily", "Sam"] });
  assert.equal((await deidentify(100)).status, 200);
  const once = await dumpRoom(100);

  assert.equal((await deidentify(100)).status, 200);

  assert.equal(await dumpRoom(100), once);
});

test("two participants sharing a name block the room and change nothing", { skip }, async () => {
  await seedRoom({ roomCode: 100, names: ["Lily", "lily"] });
  const before = await dumpRoom(100);
  const preview = await api("GET", "/rooms/100/deidentification-preview");
  assert.equal(preview.status, 409);
  assert.equal(await dumpRoom(100), before);
});

// ---------- batch ----------

test("batch run deidentifies every pending real room in the database and skips the rest", { skip }, async () => {
  await seedRoom({ roomCode: 1, names: ["Lily", "Sam"] });
  await seedRoom({ roomCode: 2, names: ["Ann"] });
  await seedRoom({ roomCode: 3, names: ["Dee", "dee"] }); // blocked: shared name
  await seedRoom({ roomCode: 4, names: ["Bot"], isTest: true }); // not part of a batch
  await seedRoom({ roomCode: 5, names: ["Eve"], completed: false }); // not completed
  const blockedBefore = await dumpRoom(3);
  const testBefore = await dumpRoom(4);
  const incompleteBefore = await dumpRoom(5);

  const preview = await api("POST", "/rooms/deidentification/batch-preview", {});
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.rooms.map((r) => [r.roomCode, r.status]), [[1, "ready"], [2, "ready"], [3, "blocked"]]);

  const run = await api("POST", "/rooms/deidentification/batch", {
    password: ADMIN_PASSWORD,
    rooms: preview.body.rooms
      .filter((r) => r.status === "ready")
      .map((r) => ({ roomCode: r.roomCode, confirmationToken: r.confirmationToken })),
  });
  assert.equal(run.status, 200);
  assert.deepEqual(run.body.totals, { ok: 2, skipped: 0, errors: 0 });

  for (const roomCode of [1, 2]) {
    const text = await dumpRoom(roomCode);
    for (const name of ["Lily", "Sam", "Ann"]) assert.equal(mentions(text, name), false, `${name} still in room ${roomCode}`);
  }
  assert.equal(await dumpRoom(3), blockedBefore);
  assert.equal(await dumpRoom(4), testBefore);
  assert.equal(await dumpRoom(5), incompleteBefore);

  const stamps = await pool.query(`SELECT "roomCode", "deidentifiedAt" IS NOT NULL AS done FROM rooms ORDER BY "roomCode"`);
  assert.deepEqual(stamps.rows.map((r) => [r.roomCode, r.done]), [[1, true], [2, true], [3, false], [4, false], [5, false]]);

  // The completed-rooms list the admin page loads now reports them as done.
  const list = await api("GET", "/rooms/isCompleted");
  assert.deepEqual(
    list.body.filter((r) => r.deidentifiedAt).map((r) => r.roomCode).sort(),
    [1, 2]
  );

  const second = await api("POST", "/rooms/deidentification/batch-preview", {});
  assert.deepEqual(second.body.rooms.map((r) => [r.roomCode, r.status]), [[1, "alreadyDone"], [2, "alreadyDone"], [3, "blocked"]]);
});

test("batch can be limited to one folder", { skip }, async () => {
  const folder = await pool.query(`INSERT INTO room_folders (name) VALUES ('Version 1') RETURNING id`);
  await seedRoom({ roomCode: 1, names: ["Lily"], folderId: folder.rows[0].id });
  await seedRoom({ roomCode: 2, names: ["Ann"] });
  const untouched = await dumpRoom(2);

  const preview = await api("POST", "/rooms/deidentification/batch-preview", { folderId: folder.rows[0].id });
  assert.deepEqual(preview.body.rooms.map((r) => r.roomCode), [1]);
  const run = await api("POST", "/rooms/deidentification/batch", {
    password: ADMIN_PASSWORD,
    rooms: [{ roomCode: 1, confirmationToken: preview.body.rooms[0].confirmationToken }],
  });

  assert.equal(run.body.totals.ok, 1);
  assert.equal(await dumpRoom(2), untouched);
});

test("a batch with a wrong password changes nothing", { skip }, async () => {
  await seedRoom({ roomCode: 1, names: ["Lily"] });
  const before = await dumpRoom(1);
  const preview = await api("POST", "/rooms/deidentification/batch-preview", {});

  const run = await api("POST", "/rooms/deidentification/batch", {
    password: "wrong",
    rooms: [{ roomCode: 1, confirmationToken: preview.body.rooms[0].confirmationToken }],
  });

  assert.equal(run.status, 401);
  assert.equal(await dumpRoom(1), before);
});

test("a database failure in one batch room rolls back only that room", { skip }, async () => {
  await seedRoom({ roomCode: 1, names: ["Lily"] });
  await seedRoom({ roomCode: 2, names: ["Ann"] });
  const failingBefore = await dumpRoom(1);
  const preview = await api("POST", "/rooms/deidentification/batch-preview", {});

  // Only updates to room 1's survey fail.
  await pool.query(`
    CREATE OR REPLACE FUNCTION fail_survey_update() RETURNS trigger AS $$
    BEGIN
      IF OLD."roomCode" = 1 THEN RAISE EXCEPTION 'simulated failure'; END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql`);
  await pool.query(`CREATE TRIGGER fail_survey_update BEFORE UPDATE ON survey FOR EACH ROW EXECUTE FUNCTION fail_survey_update()`);

  const originalError = console.error;
  console.error = () => {};
  let run;
  try {
    run = await api("POST", "/rooms/deidentification/batch", {
      password: ADMIN_PASSWORD,
      rooms: preview.body.rooms.map((r) => ({ roomCode: r.roomCode, confirmationToken: r.confirmationToken })),
    });
  } finally {
    console.error = originalError;
  }

  assert.deepEqual(run.body.results.map((r) => [r.roomCode, r.status]), [[1, "error"], [2, "ok"]]);
  assert.equal(await dumpRoom(1), failingBefore);
  assert.equal(mentions(await dumpRoom(2), "Ann"), false);
});

// ---------- one name per room at login ----------

test("a name that differs only by case or spaces cannot join the same room twice", { skip }, async () => {
  const first = await api("POST", "/users", { userName: "Lily", roomCode: 7 });
  assert.equal(first.status, 201);

  for (const name of ["lily", "LILY", "  Lily  "]) {
    const again = await api("POST", "/users", { userName: name, roomCode: 7 });
    assert.equal(again.status, 409, `"${name}" should be rejected`);
    assert.match(again.body.message, /already taken/);
  }
  const count = await pool.query(`SELECT count(*)::int AS n FROM users WHERE "roomCode" = 7`);
  assert.equal(count.rows[0].n, 1);

  const otherRoom = await api("POST", "/users", { userName: "Lily", roomCode: 8 });
  assert.equal(otherRoom.status, 201);
});

test("people joining at the same moment cannot both take one name", { skip }, async () => {
  const attempts = ["Sam", "sam", "SAM", "sAm", " Sam", "Sam "].map((userName) =>
    api("POST", "/users", { userName, roomCode: 9 })
  );
  const results = await Promise.all(attempts);

  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 5);
  const count = await pool.query(`SELECT count(*)::int AS n FROM users WHERE "roomCode" = 9`);
  assert.equal(count.rows[0].n, 1);
});
