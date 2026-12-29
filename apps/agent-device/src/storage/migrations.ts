import sql0 from "../../../../packages/client-storage/migrations/0000_initial.sql" with { type: "text" };
import sql1 from "../../../../packages/client-storage/migrations/0001_agent_workspaces.sql" with { type: "text" };
import sql2 from "../../../../packages/client-storage/migrations/0002_sparkling_yellow_claw.sql" with { type: "text" };
import sql3 from "../../../../packages/client-storage/migrations/0003_mcp_connections.sql" with { type: "text" };
import sql4 from "../../../../packages/client-storage/migrations/0004_drop_agent_mcp_servers.sql" with { type: "text" };
import sql5 from "../../../../packages/client-storage/migrations/0005_mcp_connection_icons.sql" with { type: "text" };
import sql6 from "../../../../packages/client-storage/migrations/0006_thread_cursor.sql" with { type: "text" };
import sql7 from "../../../../packages/client-storage/migrations/0007_fresh_ogun.sql" with { type: "text" };
import sql8 from "../../../../packages/client-storage/migrations/0008_memory_origin_and_attempt_cursor.sql" with { type: "text" };
import sql9 from "../../../../packages/client-storage/migrations/0009_pretty_vermin.sql" with { type: "text" };
import sql10 from "../../../../packages/client-storage/migrations/0010_turn_events_finished.sql" with { type: "text" };
import sql11 from "../../../../packages/client-storage/migrations/0011_naive_jasper_sitwell.sql" with { type: "text" };
import journal from "../../../../packages/client-storage/migrations/meta/_journal.json";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
const migrations = {
  "0000_initial.sql": sql0,
  "0001_agent_workspaces.sql": sql1,
  "0002_sparkling_yellow_claw.sql": sql2,
  "0003_mcp_connections.sql": sql3,
  "0004_drop_agent_mcp_servers.sql": sql4,
  "0005_mcp_connection_icons.sql": sql5,
  "0006_thread_cursor.sql": sql6,
  "0007_fresh_ogun.sql": sql7,
  "0008_memory_origin_and_attempt_cursor.sql": sql8,
  "0009_pretty_vermin.sql": sql9,
  "0010_turn_events_finished.sql": sql10,
  "0011_naive_jasper_sitwell.sql": sql11,
};
export async function materializeMigrations(directory: string) {
  const path = join(directory, "client-storage-migrations");
  await mkdir(join(path, "meta"), { recursive: true, mode: 0o700 });
  for (const [name, sql] of Object.entries(migrations))
    await writeFile(join(path, name), sql, { mode: 0o600 });
  await writeFile(join(path, "meta", "_journal.json"), JSON.stringify(journal), { mode: 0o600 });
  return path;
}
