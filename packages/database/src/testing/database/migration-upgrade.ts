import { testDatabaseURL } from "./environment";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

export async function withMigrationUpgrade(
  check: (sql: postgres.Sql, upgrade: () => Promise<void>) => Promise<void>,
) {
  const base = testDatabaseURL();
  const admin = postgres(base.href, { max: 1 });
  const name = `substrate_upgrade_${crypto.randomUUID().replaceAll("-", "")}_test`;
  const folder = await mkdtemp(join(tmpdir(), "substrate-migrations-"));
  const migrationsFolder = fileURLToPath(new URL("../../../migrations", import.meta.url));
  let connection: postgres.Sql | undefined;
  let migrationConnection: postgres.Sql | undefined;
  let created = false;
  try {
    await admin`CREATE DATABASE ${admin(name)}`;
    created = true;
    const url = new URL(base);
    url.pathname = `/${name}`;
    connection = postgres(url.href, { max: 1, onnotice: () => {} });
    // Drizzle changes postgres-js JSON and date codecs. Keep plain SQL fixture I/O separate.
    migrationConnection = postgres(url.href, { max: 1, onnotice: () => {} });
    const db = drizzle(migrationConnection);
    // SAFETY: The repository's Drizzle journal has entries with a tag for each SQL file.
    const journal = JSON.parse(
      await readFile(join(migrationsFolder, "meta/_journal.json"), "utf8"),
    ) as { entries: { tag: string }[] };
    journal.entries = journal.entries.slice(0, 11);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify(journal));
    await Promise.all(
      journal.entries.map(({ tag }) =>
        copyFile(join(migrationsFolder, `${tag}.sql`), join(folder, `${tag}.sql`)),
      ),
    );
    await migrate(db, { migrationsFolder: folder });
    await check(connection, () => migrate(db, { migrationsFolder }));
  } finally {
    try {
      await connection?.end();
      await migrationConnection?.end();
      if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
    } finally {
      await admin.end();
      await rm(folder, { recursive: true, force: true });
    }
  }
}
