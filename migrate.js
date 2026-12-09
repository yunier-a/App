const { pool, applyMigrations } = require("./database");

async function main() {
  if (!pool) {
    throw new Error("Configura DATABASE_URL antes de ejecutar las migraciones.");
  }

  try {
    await applyMigrations(pool);
    console.log("Todas las migraciones terminaron correctamente.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("No se pudieron aplicar las migraciones:", error);
  process.exitCode = 1;
});
