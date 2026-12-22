import fs from "fs";
import path from "path";
import dotenv from "dotenv";

// Load backend .env BEFORE importing database.ts (even when invoked from repo root)
dotenv.config({ path: path.resolve(__dirname, "../.env") });

async function runMigrations(): Promise<void> {
  const { db } = await import("../src/config/database");
  const migrationsDir = path.resolve(__dirname, "../migrations");

  console.log("====================================================");
  console.log(" SAFORA SQL Migration Runner");
  console.log("====================================================");

  if (!fs.existsSync(migrationsDir)) {
    console.log(`[INFO] No migrations directory found at ${migrationsDir}`);
    return;
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  if (files.length === 0) {
    console.log("[INFO] No .sql migration files found.");
    return;
  }

  const client = await db.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const appliedRes = await client.query(
      "SELECT version FROM schema_migrations ORDER BY version ASC;",
    );
    const applied = new Set<string>(
      appliedRes.rows.map((r: { version: string }) => r.version),
    );

    let appliedCount = 0;

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`[SKIP] ${file} (already applied)`);
        continue;
      }

      const filePath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(filePath, "utf8");

      console.log(`[RUN ] Applying ${file}...`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (version) VALUES ($1);",
          [file],
        );
        await client.query("COMMIT");
        appliedCount++;
        console.log(`[DONE] Applied ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        console.error(`[FAIL] Rolled back ${file}:`, err);
        throw err;
      }
    }

    console.log("----------------------------------------------------");
    console.log(
      `[SUMMARY] ${appliedCount} migration(s) applied, ${files.length - appliedCount} skipped.`,
    );
    console.log("====================================================");
  } finally {
    client.release();
    await db.end();
  }
}

runMigrations().catch((err) => {
  console.error("[FATAL] Migration run failed:", err);
  process.exit(1);
});
