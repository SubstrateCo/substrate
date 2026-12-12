import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { expect, test } from "bun:test";

test("all existing agents receive the same attention defaults without enabling disabled agents or changing homes", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const deviceId = crypto.randomUUID();
    await upgrade({
      after: "0062_discussion_thread_lookup",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES ('a', 'A', 'a')`;
        await sql`INSERT INTO "user" (id, name, email) VALUES ('alice', 'Alice', 'a@example.com')`;
        await sql`INSERT INTO desktop_devices (id, user_id, installation_id, name, platform)
          VALUES (${deviceId}, 'alice', gen_random_uuid(), 'Laptop', 'win32')`;
        await sql`INSERT INTO user_agents
          (id, organization_id, user_id, name, instructions, harness, avatar_code, enabled, home_device_id)
          SELECT gen_random_uuid(), 'a', 'alice', name, '', 'claude', '100000', name <> 'disabled', ${deviceId}::uuid
          FROM (VALUES ('default'), ('disabled'), ('opted_out')) AS agents(name)`;
        await sql`INSERT INTO user_agent_triggers (user_agent_id, kind, enabled)
          SELECT id, 'mention', false FROM user_agents WHERE name = 'opted_out'`;
      },
    });
    const rows =
      await sql`SELECT name, enabled, activity, autonomy, home_device_id FROM user_agents ORDER BY name`;
    const defaults = { activity: "assigned", autonomy: "prepare", home_device_id: deviceId };
    expect([...rows]).toEqual([
      { name: "default", enabled: true, ...defaults },
      { name: "disabled", enabled: false, ...defaults },
      { name: "opted_out", enabled: true, ...defaults },
    ]);
  });
});
