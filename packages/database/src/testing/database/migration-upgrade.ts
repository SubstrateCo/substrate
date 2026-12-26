import type { Database } from "../../core/executor";
import { testDatabaseURL } from "./environment";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

/** A manual step between two migrations, as a deployment that pauses to backfill data. */
export interface UpgradePause {
  after: string;
  run: () => Promise<void>;
}

export async function withMigrationUpgrade(
  check: (
    sql: postgres.Sql,
    upgrade: (...pauses: UpgradePause[]) => Promise<void>,
    db: Database,
  ) => Promise<void>,
  through?: string,
  afterDisconnect?: (connectionString: string) => Promise<void>,
) {
  const base = testDatabaseURL();
  const admin = postgres(base.href, { max: 1 });
  const name = `substrate_upgrade_${crypto.randomUUID().replaceAll("-", "")}_test`;
  const folders: string[] = [];
  const migrationsFolder = fileURLToPath(new URL("../../../migrations", import.meta.url));
  let connection: postgres.Sql | undefined;
  let migrationConnection: postgres.Sql | undefined;
  let created = false;
  // SAFETY: The repository's Drizzle journal has entries with a tag for each SQL file.
  const journal = JSON.parse(
    await readFile(join(migrationsFolder, "meta/_journal.json"), "utf8"),
  ) as { entries: { tag: string }[] };
  /** A migrations folder with the journal's first `count` migrations. */
  async function firstMigrations(count: number) {
    const folder = await mkdtemp(join(tmpdir(), "substrate-migrations-"));
    folders.push(folder);
    const entries = journal.entries.slice(0, count);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
    await Promise.all(
      entries.map(({ tag }) =>
        copyFile(join(migrationsFolder, `${tag}.sql`), join(folder, `${tag}.sql`)),
      ),
    );
    return folder;
  }
  try {
    await admin`CREATE DATABASE ${admin(name)}`;
    created = true;
    const url = new URL(base);
    url.pathname = `/${name}`;
    connection = postgres(url.href, { max: 1, onnotice: () => {} });
    // Drizzle changes postgres-js JSON and date codecs. Keep plain SQL fixture I/O separate.
    migrationConnection = postgres(url.href, { max: 1, onnotice: () => {} });
    const db = drizzle(migrationConnection);
    await migrate(db, { migrationsFolder: await firstMigrations(11) });
    await check(
      connection,
      async (...pauses) => {
        for (const pause of pauses) {
          const index = journal.entries.findIndex(({ tag }) => tag === pause.after);
          if (index < 0) throw new Error(`Unknown migration ${pause.after}.`);
          await migrate(db, { migrationsFolder: await firstMigrations(index + 1) });
          await pause.run();
        }
        let targetFolder = migrationsFolder;
        // Existing installations commit the enum release before creating the tables that use it.
        if (!through && !pauses.some((pause) => pause.after >= "0114_tables_entity_types")) {
          const enumRelease = journal.entries.findIndex(
            ({ tag }) => tag === "0114_tables_entity_types",
          );
          await migrate(db, { migrationsFolder: await firstMigrations(enumRelease + 1) });
        }
        if (through) {
          const index = journal.entries.findIndex(({ tag }) => tag === through);
          if (index < 0) throw new Error(`Unknown migration ${through}.`);
          targetFolder = await firstMigrations(index + 1);
        }
        await migrate(db, { migrationsFolder: targetFolder });
      },
      db,
    );
    if (afterDisconnect) {
      await connection.end();
      connection = undefined;
      await migrationConnection.end();
      migrationConnection = undefined;
      await afterDisconnect(url.href);
    }
  } finally {
    try {
      await connection?.end();
      await migrationConnection?.end();
      if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
    } finally {
      await admin.end();
      await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
    }
  }
}
