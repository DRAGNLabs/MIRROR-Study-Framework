export class NameTakenError extends Error {
  constructor() {
    super("That name is already taken in this room. Please use a different name.");
    this.name = "NameTakenError";
  }
}

// Creates a user in a room unless someone there already has the same name,
// ignoring upper/lower case and spaces at the start or end. Deidentification
// replaces names, so two people in one room must never share one.
// The room is locked while checking so two people joining at the same moment
// cannot both get the name.
export async function createRoomUser(pool, userName, roomCode) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [roomCode]);

    const existing = await client.query(
      `SELECT 1 FROM users
       WHERE "roomCode" = $1 AND LOWER(BTRIM("userName")) = LOWER(BTRIM($2))
       LIMIT 1`,
      [roomCode, userName]
    );
    if (existing.rowCount > 0) throw new NameTakenError();

    const result = await client.query(
      `INSERT INTO users ("userName", "roomCode")
       VALUES ($1, $2)
       RETURNING "userId", "userName", "roomCode"`,
      [userName, roomCode]
    );
    await client.query("COMMIT");
    return result.rows[0];
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Failed to roll back user creation:", rollbackError);
    }
    throw err;
  } finally {
    client.release();
  }
}
