import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import db from "../db.js";

process.env.OPEN_ROUTER_API_KEY ||= "test-key";
const { default: router } = await import("./roomsRouter.js");

test("global role counts track human assignments across rooms atomically", async () => {
  const originalQuery = db.query;
  const originalConnect = db.connect;
  let state = {
    rooms: {
      100: { isTest: false, trackRoles: true },
      200: { isTest: false, trackRoles: true },
      300: { isTest: true, trackRoles: true },
      400: { isTest: false, trackRoles: false },
    },
    users: {
      1: { roomCode: 100, role: 0 },
      2: { roomCode: 200, role: 0 },
      3: { roomCode: 300, role: 0 },
      4: { roomCode: 100, role: 0 },
      5: { roomCode: 400, role: 0 },
    },
    counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  };
  let failGlobalUpdate = false;

  db.query = async (sql) => {
    assert.match(sql, /SELECT role, count FROM global_role_counts/);
    const rows = Object.entries(state.counts)
      .map(([role, count]) => ({ role: Number(role), count }))
      .sort((a, b) => a.count - b.count || a.role - b.role);
    return { rows, rowCount: rows.length };
  };
  db.connect = async () => {
    let pending;
    return {
      async query(sql, params = []) {
        if (sql === "BEGIN") {
          pending = structuredClone(state);
        } else if (sql === "COMMIT") {
          state = pending;
        } else if (sql === "ROLLBACK") {
          pending = undefined;
        } else if (sql.startsWith('SELECT "isTest", "trackRoles"')) {
          const room = pending.rooms[params[0]];
          return { rowCount: room ? 1 : 0, rows: room ? [{ isTest: room.isTest, trackRoles: room.trackRoles }] : [] };
        } else if (sql.startsWith("SELECT role FROM users")) {
          const user = pending.users[params[0]];
          const matches = user && user.roomCode === Number(params[1]);
          return { rowCount: matches ? 1 : 0, rows: matches ? [{ role: user.role }] : [] };
        } else if (sql.startsWith("UPDATE users")) {
          pending.users[params[1]].role = params[0];
        } else if (sql.startsWith("UPDATE global_role_counts")) {
          if (failGlobalUpdate) throw new Error("simulated failure");
          pending.counts[params[0]]++;
          return { rowCount: 1 };
        } else {
          throw new Error(`Unexpected SQL: ${sql}`);
        }
        return { rowCount: 1, rows: [] };
      },
      release() {},
    };
  };

  const app = express();
  app.use(express.json());
  app.use("/api/rooms", router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/rooms`;
  const assign = (room, user, role) => fetch(`${base}/${room}/users/${user}/role`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role }),
  });

  try {
    const initial = await (await fetch(`${base}/role-counts`)).json();
    assert.deepEqual(initial.columns.map(({ role, count }) => [role, count]),
      [[1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]);
    assert.equal((await assign(100, 1, 2)).status, 200);
    assert.equal((await assign(200, 2, 2)).status, 200);
    assert.equal((await assign(300, 3, 5)).status, 200);
    assert.equal((await assign(400, 5, 3)).status, 200);
    const retry = await (await assign(100, 1, 1)).json();
    assert.equal(retry.role, 2);
    assert.equal(state.counts[2], 2);
    assert.equal(state.counts[5], 0);
    assert.equal(state.counts[3], 0);
    assert.equal(state.users[5].role, 3);
    const sorted = await (await fetch(`${base}/role-counts`)).json();
    assert.deepEqual(sorted.columns.map(({ role }) => role), [1, 3, 4, 5, 2]);
    assert.deepEqual(sorted.columns[4], { role: 2, column: "role_two_count", count: 2 });
    assert.equal((await assign(100, 4, 6)).status, 400);
    assert.equal((await assign(200, 4, 1)).status, 404);

    failGlobalUpdate = true;
    const originalError = console.error;
    console.error = () => {};
    try {
      assert.equal((await assign(100, 4, 1)).status, 500);
    } finally {
      console.error = originalError;
    }
    assert.equal(state.users[4].role, 0);
    assert.equal(state.counts[1], 0);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    db.query = originalQuery;
    db.connect = originalConnect;
  }
});
