const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const MIGRATIONS = [
  "001_initial.sql",
  "002_push_subscriptions.sql",
  "003_creator_mode.sql",
  "004_creator_metrics.sql",
  "005_creator_content_ids.sql",
  "006_messaging_features.sql",
];

const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ...(process.env.DATABASE_SSL === "false"
        ? { ssl: false }
        : process.env.DATABASE_SSL === "true"
          ? { ssl: { rejectUnauthorized: true } }
          : {}),
    })
  : null;

async function applyMigrations(database = pool) {
  if (!database) {
    throw new Error("DATABASE_URL es obligatorio para aplicar las migraciones.");
  }

  for (const migrationName of MIGRATIONS) {
    const migration = fs.readFileSync(
      path.join(__dirname, "migrations", migrationName),
      "utf8"
    );
    await database.query(migration);
    console.log(`Migración aplicada: ${migrationName}`);
  }
}

async function initializeDatabase(initialState) {
  if (!pool) return initialState;

  await applyMigrations(pool);

  const result = await pool.query(
    "SELECT value FROM app_state WHERE key = $1",
    ["social"]
  );
  if (result.rowCount > 0) return result.rows[0].value;

  await pool.query(
    "INSERT INTO app_state (key, value) VALUES ($1, $2::jsonb)",
    ["social", JSON.stringify(initialState)]
  );
  return initialState;
}

async function persistState(state, database = pool) {
  if (!database) return;
  await database.query(
    `INSERT INTO app_state (key, value, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key)
     DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    ["social", JSON.stringify(state)]
  );
}

module.exports = { pool, applyMigrations, initializeDatabase, persistState };
