// Runs the database tests against a throwaway Postgres container.
//   npm run test:db
// Needs Docker. To use a Postgres you already have instead, set
// TEST_DATABASE_URL (for example postgres://user:pass@localhost:5432/testdb)
// and run: node --test tests/db/deidentifyDb.test.js   (the tests wipe the rooms, users, survey and
// room_folders tables, so never point it at real data).
import { spawnSync } from "node:child_process";
import pg from "pg";

const NAME = "mirror-deidentify-test-pg";
const PORT = 55432;
const URL = `postgres://postgres:test@localhost:${PORT}/postgres`;

function docker(args, options = {}) {
  return spawnSync("docker", args, { encoding: "utf8", ...options });
}

async function waitForPostgres() {
  for (let attempt = 0; attempt < 60; attempt++) {
    const client = new pg.Client({ connectionString: URL });
    try {
      await client.connect();
      await client.query("SELECT 1");
      await client.end();
      return;
    } catch {
      await client.end().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw new Error("Postgres did not become ready in time");
}

let exitCode = 1;
try {
  docker(["rm", "-f", NAME]);
  const started = docker([
    "run", "-d", "--rm", "--name", NAME,
    "-e", "POSTGRES_PASSWORD=test",
    "-p", `${PORT}:5432`,
    "postgres:16-alpine",
  ]);
  if (started.status !== 0) {
    throw new Error(`Could not start Postgres with Docker:\n${started.stderr}`);
  }
  await waitForPostgres();

  const run = spawnSync(process.execPath, ["--test", "tests/db/deidentifyDb.test.js"], {
    stdio: "inherit",
    env: { ...process.env, TEST_DATABASE_URL: URL },
  });
  exitCode = run.status ?? 1;
} catch (err) {
  console.error(err.message);
} finally {
  docker(["rm", "-f", NAME]);
}
process.exit(exitCode);
