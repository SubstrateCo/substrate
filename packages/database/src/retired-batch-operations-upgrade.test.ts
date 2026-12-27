import { withMigrationUpgrade } from "./testing/database/migration-upgrade";
import { expect, test } from "bun:test";
import type postgres from "postgres";

const retired = [
  "change_contact_detail",
  "set_contact_affiliation",
  "remove_contact_affiliation",
  "link_records",
  "unlink_records",
  "list_routines",
  "list_wakes",
  "move_to_sidebar_section",
  "update_sidebar_section",
  "get_record",
  "request_access",
  "share_record",
  "attach_file",
  "create_interface",
  "update_interface",
  "create_custom_table",
  "configure_custom_table",
  "mutate_custom_rows",
  "query_custom_rows",
  "create_channel",
  "update_channel",
  "settle_thread",
  "edit_message",
  "create_folder",
  "save_file",
  "update_file_record",
  "subscribe",
  "update_subscription",
  "unsubscribe",
];

async function snapshot(sql: postgres.Sql, table: string) {
  return [
    ...(await sql<
      { version: string; row: { id: string; [key: string]: postgres.JSONValue } }[]
    >`SELECT xmin::text AS version, to_jsonb(t) AS row
      FROM ${sql(table)} t ORDER BY to_jsonb(t)::text`),
  ];
}

test("retired batches expire native and external approvals without rewriting history or leaving waiting work", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const native = crypto.randomUUID();
    const external = crypto.randomUUID();
    const device = crypto.randomUUID();
    const actors = new Map<string, string>();
    const expired = new Set<string>();
    const waiting = new Map<string, { turn: string; session: string }>();
    const work = new Map<string, string>();
    const inbox = new Map<string, string>();
    let requestsBefore: Awaited<ReturnType<typeof snapshot>> = [];
    let receiptsBefore: Awaited<ReturnType<typeof snapshot>> = [];
    let turnsBefore: Awaited<ReturnType<typeof snapshot>> = [];
    let sessionsBefore: Awaited<ReturnType<typeof snapshot>> = [];
    let itemsBefore: Awaited<ReturnType<typeof snapshot>> = [];
    let inboxBefore: Awaited<ReturnType<typeof snapshot>> = [];
    let deliveriesBefore: Awaited<ReturnType<typeof snapshot>> = [];
    const makeTurn = async (name: string, status = "completed") => {
      const session = crypto.randomUUID();
      const turn = crypto.randomUUID();
      await sql`INSERT INTO agent_sessions
        (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id, key, kind, status)
        VALUES (${session}, 'upgrade', ${native}, ${actors.get(native)!}, 'owner',
          ${`dm:${session}`}, 'dm', ${status === "completed" ? "idle" : "working"})`;
      await sql`INSERT INTO agent_turns
        (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
          session_id, folder_key, kind, status, execution_slot, collaboration_state,
          lease_device_id, lease_expires_at)
        VALUES (${turn}, 'upgrade', ${native}, ${actors.get(native)!}, 'owner',
          ${session}, ${turn}, 'attended', ${status}, ${waiting.size}, 'active',
          ${status === "completed" ? null : device},
          ${status === "completed" ? null : new Date(Date.now() + 60_000)})`;
      const result = { turn, session };
      waiting.set(name, result);
      return result;
    };
    const proposal = async (
      agent: string,
      tool: string,
      input: postgres.JSONValue,
      status = "pending",
      turn?: string,
    ) => {
      const id = crypto.randomUUID();
      const session = [...waiting.values()].find((value) => value.turn === turn)?.session;
      await sql`INSERT INTO agent_requests
        (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
          turn_id, session_key, kind, mode, payload, proposed_action, action_hash, target_basis,
          status, outcome)
        VALUES (${id}, 'upgrade', ${agent}, ${actors.get(agent)!}, 'owner',
          ${turn ?? null}, ${session ? `dm:${session}` : null}, 'proposal', 'async', '{}',
          ${sql.json({ tool, input })}, ${`unchanged:${id}`}, '{"entities":{}}', ${status},
          ${status === "executed" ? sql.json({ status: "executed", result: { preserved: true } }) : null})`;
      await sql`INSERT INTO idempotent_requests
        (organization_id, actor_entity_id, operation, request_id, fingerprint, result)
        VALUES ('upgrade', ${actors.get(agent)!}, ${tool}, ${id}, 'original fingerprint',
          ${sql.json(status === "executed" ? { preserved: true } : { pending: { requestId: id } })})`;
      return id;
    };
    const item = async (name: string, request: string, turn: string, status: string) => {
      const id = crypto.randomUUID();
      const session = [...waiting.values()].find((value) => value.turn === turn)!.session;
      await sql`INSERT INTO agent_work_items
        (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
          session_id, source, source_ref, lane, dedupe_key, available_at, deadline_at, status, turn_id)
        VALUES (${id}, 'upgrade', ${native}, ${actors.get(native)!}, 'owner', ${session},
          'approval_result', ${sql.json({ source: "approval_result", requestId: request })},
          'foreground', ${id}, now(), now() + interval '1 day', ${status}, ${turn})`;
      work.set(name, id);
    };
    await upgrade(
      {
        // Tables' enum release must commit before its tables are installed.
        after: "0114_tables_entity_types",
        run: async () => {},
      },
      {
        after: "0119_domain_invariants",
        run: async () => {
          await sql`INSERT INTO organization (id, name, slug) VALUES ('upgrade', 'Upgrade', 'upgrade')`;
          await sql`INSERT INTO "user" (id, name, email) VALUES ('owner', 'Owner', 'owner@example.com')`;
          await sql`INSERT INTO desktop_devices (id, user_id, installation_id, name, platform)
            VALUES (${device}, 'owner', gen_random_uuid(), 'Desktop', 'win32')`;
          for (const agent of [native, external]) {
            const actor = crypto.randomUUID();
            actors.set(agent, actor);
            await sql`INSERT INTO user_agents
              (id, organization_id, user_id, name, instructions, kind, harness, provider, avatar_code)
              VALUES (${agent}, 'upgrade', 'owner', ${agent}, '',
                ${agent === native ? "harness" : "external"},
                ${agent === native ? "opencode" : null}, ${agent === external ? "chatgpt" : null}, '100000')`;
            await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
              VALUES (${actor}, 'upgrade', 'actor', ${actor})`;
            await sql`INSERT INTO actors (entity_id, organization_id, type, user_agent_id)
              VALUES (${actor}, 'upgrade', 'agent', ${agent})`;
          }
          const history = await makeTurn("history");
          for (const agent of [native, external]) {
            for (const tool of retired) {
              expired.add(
                await proposal(
                  agent,
                  tool,
                  {},
                  "pending",
                  agent === native ? history.turn : undefined,
                ),
              );
              for (const status of ["executed", "declined", "expired", "cancelled", "superseded"])
                await proposal(
                  agent,
                  tool,
                  {},
                  status,
                  agent === native ? history.turn : undefined,
                );
            }
            expired.add(
              await proposal(
                agent,
                "delete_custom_rows",
                { mutations: [] },
                "pending",
                agent === native ? history.turn : undefined,
              ),
            );
            await proposal(
              agent,
              "delete_custom_rows",
              { mutations: [] },
              "executed",
              agent === native ? history.turn : undefined,
            );
            await proposal(
              agent,
              "delete_custom_rows",
              { recordIds: [crypto.randomUUID()] },
              "pending",
              agent === native ? history.turn : undefined,
            );
            await proposal(
              agent,
              "get_records",
              { recordIds: [] },
              "pending",
              agent === native ? history.turn : undefined,
            );
          }
          for (const [name, state] of [
            ["retired only", "waiting"],
            ["mixed", "waiting"],
            ["running", "running"],
          ] as const) {
            const { turn } = await makeTurn(name, state);
            const request = await proposal(native, "share_record", {}, "pending", turn);
            expired.add(request);
            if (name === "mixed") await proposal(native, "share_records", {}, "pending", turn);
            for (const status of [
              "pending",
              "submitted",
              "confirmed_unconsumed",
              "uncertain",
              "consumed",
            ])
              await item(`${name}:${status}`, request, turn, status);
          }
          // Ordinary work already delivered to a now-cancelled waiting turn cannot be retried.
          await item(
            "waiting input",
            crypto.randomUUID(),
            waiting.get("retired only")!.turn,
            "submitted",
          );
          const preserved = await proposal(native, "share_records", {}, "pending", history.turn);
          await item("current request", preserved, history.turn, "pending");
          const retiredExternal = await proposal(external, "subscribe", {});
          expired.add(retiredExternal);
          const currentExternal = await proposal(external, "subscribe_records", {});
          const channel = crypto.randomUUID();
          await sql`INSERT INTO external_wake_channels
            (id, assistant_id, kind, url, secret_ciphertext)
            VALUES (${channel}, ${external}, 'webhook', 'https://example.com/wake', 'secret')`;
          for (const [name, request] of [
            ["retired", retiredExternal],
            ["current", currentExternal],
            ["source", null],
          ] as const) {
            const id = crypto.randomUUID();
            inbox.set(name, id);
            await sql`INSERT INTO external_inbox_items
              (id, organization_id, assistant_id, reason, source_ref, dedupe_key)
              VALUES (${id}, 'upgrade', ${external}, 'approval_result',
                ${sql.json(request ? { requestId: request } : {})}, ${id})`;
            await sql`INSERT INTO external_wake_deliveries (channel_id, item_id)
              VALUES (${channel}, ${id})`;
          }
          await sql`UPDATE agent_requests SET source_item_id = ${inbox.get("source")!}
            WHERE id = ${retiredExternal}`;
          requestsBefore = await snapshot(sql, "agent_requests");
          receiptsBefore = await snapshot(sql, "idempotent_requests");
          turnsBefore = await snapshot(sql, "agent_turns");
          sessionsBefore = await snapshot(sql, "agent_sessions");
          itemsBefore = await snapshot(sql, "agent_work_items");
          inboxBefore = await snapshot(sql, "external_inbox_items");
          deliveriesBefore = await snapshot(sql, "external_wake_deliveries");
        },
      },
    );
    const after = await snapshot(sql, "agent_requests");
    for (const before of requestsBefore) {
      const row = after.find((entry) => entry.row.id === before.row.id)!;
      if (expired.has(before.row.id)) {
        expect(row.row).toEqual({
          ...before.row,
          status: "expired",
          resolved_at: expect.any(String),
          delivered_at: expect.any(String),
        });
      } else expect(row).toEqual(before);
    }
    expect(await snapshot(sql, "idempotent_requests")).toEqual(receiptsBefore);
    const cancelled = waiting.get("retired only")!;
    const turnsAfter = await snapshot(sql, "agent_turns");
    for (const before of turnsBefore) {
      const row = turnsAfter.find((entry) => entry.row.id === before.row.id)!;
      if (before.row.id === cancelled.turn)
        expect(row.row).toEqual({
          ...before.row,
          status: "cancelled",
          auto_continue: false,
          finished_at: expect.any(String),
          collaboration_state: "stopped",
          lease_device_id: null,
          lease_expires_at: null,
        });
      else expect(row).toEqual(before);
    }
    const sessionsAfter = await snapshot(sql, "agent_sessions");
    for (const before of sessionsBefore) {
      const row = sessionsAfter.find((entry) => entry.row.id === before.row.id)!;
      if (before.row.id === cancelled.session)
        expect(row.row).toEqual({ ...before.row, status: "idle", updated_at: expect.any(String) });
      else expect(row).toEqual(before);
    }
    const itemsAfter = await snapshot(sql, "agent_work_items");
    for (const before of itemsBefore) {
      const row = itemsAfter.find((entry) => entry.row.id === before.row.id)!;
      if (before.row.status !== "consumed" && before.row.id !== work.get("current request"))
        expect(row.row).toEqual({
          ...before.row,
          status: "dropped",
          reason: "Agent operation retired",
        });
      else expect(row).toEqual(before);
    }
    const inboxAfter = await snapshot(sql, "external_inbox_items");
    for (const before of inboxBefore) {
      const row = inboxAfter.find((entry) => entry.row.id === before.row.id)!;
      if (before.row.id === inbox.get("retired"))
        expect(row.row).toEqual({
          ...before.row,
          state: "handled",
          handled_at: expect.any(String),
          revision: 2,
        });
      else expect(row).toEqual(before);
    }
    expect(await snapshot(sql, "external_wake_deliveries")).toEqual(
      deliveriesBefore.filter((entry) => entry.row.item_id !== inbox.get("retired")),
    );
  });
}, 60_000);
