import { proposalOutcome } from "@substrate/contracts/agent-work";

import { seedMigrationUpgrade, taskActions } from "./testing/database/migration-seed";
import { withMigrationUpgrade } from "./testing/database/migration-upgrade";
import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

test("0010 databases upgrade to the record platform without losing data or stored calls", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const s = await seedMigrationUpgrade(sql);
    const definition = {
      spec: {
        root: "heading",
        elements: { heading: { type: "Heading", props: { text: "Records" } } },
      },
      scripts: { load: "return {}", actions: { refresh: "return {}" } },
    };
    const load = [
      'const label = "substrate.get_task(input)";',
      "const pattern = /substrate.get_task(input)/;",
      "const template = `keep substrate.get_task(input)`;",
      "// substrate.get_project(input)",
      "const task = await substrate.get_task({ taskId: state.taskId });",
      "const project = await substrate.get_project(input);",
      "const account = await substrate.get_crm_record(input);",
      "const contact = await substrate.get_contact(input);",
      "const company = await substrate.get_company(input);",
      "const interaction = await substrate.get_interaction(input);",
      "const table = await substrate.get_table(input);",
      "const view = await substrate.get_interface(input);",
      "const event = await substrate.get_calendar_event(input);",
      "return { task, project, account, contact, company, interaction, table, view, event };",
    ].join("\n");
    const oldDefinition = {
      ...definition,
      scripts: {
        load,
        actions: {
          refresh: "return await substrate . get_table_row(input)",
          history: "return substrate.list_activity(input)",
        },
      },
    };
    const pages = [];
    for (const [name, body] of [
      ["Old reads", oldDefinition],
      ["Unchanged", definition],
      [
        "Account writes",
        { ...definition, scripts: { load: "return substrate.create_crm_account(input)" } },
      ],
    ] as const) {
      const id = await s.entity("interface");
      await sql`INSERT INTO interfaces (entity_id, organization_id, name) VALUES (${id}, ${s.org}, ${name})`;
      await sql`INSERT INTO interface_versions
        (organization_id, interface_entity_id, version, definition, actor_entity_id)
        VALUES (${s.org}, ${id}, 1, ${sql.json(body)}, ${s.alice})`;
      pages.push(id);
    }

    const partner = "upgrade-partner";
    const channel = crypto.randomUUID();
    const subscription = crypto.randomUUID();
    const typeWatch = crypto.randomUUID();
    const taskVariant = crypto.randomUUID();
    const writeActions = {
      createCompany: "return substrate.create_company(input)",
      updateCompany: "return substrate.update_company(input)",
      createContact: "return substrate.create_contact(input)",
      updateContact: "return substrate.update_contact(input)",
      createInteraction: "return substrate.create_interaction(input)",
      updateInteraction: "return substrate.update_interaction(input)",
      createProject: "return substrate.create_project(input)",
      updateProject: "return substrate.update_project(input)",
      createTask:
        "return substrate . create_task({ ...input, title: ['Nested', 'task'].join(' ') })",
      updateTask: "return substrate.update_task(input)",
      updateTasks: "return substrate.update_tasks(input)",
      archive: "return substrate.archive_record(input)",
      listTables: "return substrate.list_tables(input)",
      listTablesDefault: "return substrate.list_tables()",
      queryRows: "return substrate.query_table_rows(input)",
      responsible: "return substrate.list_responsible_records(input)",
      contacts: "return substrate.list_contacts(input)",
      companies: "return substrate.list_companies(input)",
      interactions: "return substrate.list_interactions(input)",
    };
    const writeDefinition = {
      ...definition,
      scripts: { load: "return substrate.create_project(input)", actions: writeActions },
    };
    const untouchedLoad = [
      'const text = "substrate.create_task(input)";',
      "const single = 'substrate.update_contact(input)';",
      "const template = `keep ${substrate.create_task(input)}`;",
      "const pattern = /substrate.create_task(input)/;",
      "const escaped = /[\\/]substrate.update_task(input)/;",
      "// substrate.create_company(input)",
      "/* substrate.update_company(input) */",
      'const queryText = "substrate.list_tables(input) substrate.list_contacts(input)";',
      "// substrate.list_interactions(input)",
      "other.substrate.create_task(input);",
      "other . substrate . create_task(input);",
      "mysubstrate.create_task(input);",
      "$substrate.create_task(input);",
      "substrate.create_tasks(input);",
      "substrate.update_projects(input);",
      "substrate.archive_records(input);",
      'substrate["create_task"](input);',
      "const alias = substrate.create_task;",
      "return {};",
    ].join("\n");
    const untouchedDefinition = {
      ...definition,
      spec: {
        ...definition.spec,
        elements: {
          heading: { type: "Heading", props: { text: "substrate.create_task(input)" } },
        },
      },
      scripts: { load: untouchedLoad, actions: { keep: untouchedLoad } },
    };
    const writePages: string[] = [];
    // 0031 requires each agent's organization, which deployments fill in by hand after 0030.
    await upgrade(
      {
        after: "0030_curly_wrecker",
        run: async () => {
          await sql`UPDATE user_agents SET organization_id = ${s.org}`;
        },
      },
      {
        // 0035 swaps the id primary keys of join tables for composite keys and drops columns.
        after: "0034_solid_earthquake",
        run: async () => {
          await sql`INSERT INTO calendar_event_attendees
            (organization_id, event_entity_id, email, normalized_email, response_status)
            VALUES (${s.org}, ${s.event}, 'Ada@Example.com', 'ada@example.com', 'accepted')`;
          await sql`INSERT INTO table_row_actors
            (organization_id, table_entity_id, row_entity_id, column_id, actor_entity_id)
            VALUES (${s.org}, ${s.table}, ${s.row}, ${s.columns[1]!}, ${s.alice})`;
          await sql`INSERT INTO table_row_references
            (organization_id, table_entity_id, row_entity_id, column_id, referenced_entity_id, position)
            VALUES (${s.org}, ${s.table}, ${s.row}, ${s.columns[2]!}, ${s.company}, 0)`;
          await sql`INSERT INTO organization (id, name, slug)
            VALUES (${partner}, 'Partner', 'upgrade-partner')`;
          await sql`INSERT INTO organization_connections
            (organization_id, partner_organization_id, approval, approved_by)
            VALUES (${s.org}, ${partner}, 'active', 'alice')`;
          await sql`INSERT INTO messaging_conversations (id, organization_id, kind, private, created_by, name)
            VALUES (${channel}, ${s.org}, 'channel', false, 'alice', 'Shared')`;
          await sql`INSERT INTO messaging_connections
            (conversation_id, host_organization_id, organization_id, approved_by)
            VALUES (${channel}, ${s.org}, ${partner}, 'alice')`;
        },
      },
      {
        // 0042 drops agent_subscriptions.noise_since and replaces an entities index.
        after: "0041_reduce_physical_work",
        run: async () => {
          await sql`INSERT INTO agent_subscriptions (id, organization_id, user_agent_id,
              agent_actor_entity_id, owner_user_id, scope, scope_entity_id, level, status,
              created_by, instructions, destination_conversation_id, groups, noise_since)
            SELECT ${subscription}, a.organization_id, a.user_agent_id, a.entity_id, 'alice',
              'record', ${s.task}, 'report', 'active', 'owner', 'Watch it.', ${s.discussion},
              '["updated"]', ${s.date}
            FROM actors a WHERE a.type = 'agent'`;
        },
      },
      {
        after: "0095_desktop_one_task",
        run: async () => {
          // Only 0011 needs this receipt to recover the task's source link.
          await sql`DELETE FROM idempotent_requests WHERE request_id = ${s.requestIds.followUp!}`;
          await sql`INSERT INTO crm_settings (organization_id, pipeline_version)
            VALUES (${s.org}, 1), (${partner}, 1)`;
          await sql`INSERT INTO crm_stages (organization_id, name, position)
            SELECT organization_id, name, position FROM crm_settings CROSS JOIN
              (VALUES ('Qualification', 0), ('Discovery', 1), ('Proposal', 2), ('Negotiation', 3))
              AS stages(name, position)`;
          await sql`INSERT INTO member (id, organization_id, user_id, role)
            VALUES ('owner', ${s.org}, 'alice', 'owner')`;
          await sql`INSERT INTO organization_apps (organization_id, app_id, enabled)
            VALUES (${s.org}, 'crm', true), (${partner}, 'crm', true), (${s.org}, 'tasks', true)`;
          await sql`UPDATE user_agents SET disabled_apps = '["tasks"]'`;
          await sql`INSERT INTO notification_workspace_preferences (organization_id, user_id, assignments)
            VALUES (${s.org}, 'alice', false)`;
          await sql`INSERT INTO agent_subscriptions (id, organization_id, user_agent_id,
              agent_actor_entity_id, owner_user_id, scope, entity_types, groups, changed_fields,
              status, created_by, instructions, destination_conversation_id)
            SELECT ${typeWatch}, organization_id, user_agent_id, agent_actor_entity_id,
              owner_user_id, 'type', '["company","task"]', '["content","comments"]',
              '["title"]', status, created_by, instructions, destination_conversation_id
            FROM agent_subscriptions WHERE id = ${subscription}`;
          await sql`INSERT INTO object_variant_catalogs (organization_id, object_key, scope_id, catalog)
            VALUES (${s.org}, 'task', ${s.project}, '{"variants":[],"lifecycles":[]}')`;
          await sql`INSERT INTO object_variant_records
            (organization_id, object_key, scope_id, entity_id, variant_id, revision)
            VALUES (${s.org}, 'task', ${s.project}, ${s.task}, ${taskVariant}, 1)`;
        },
      },
      {
        after: "0096_remove_crm",
        run: async () => {
          for (const [name, body] of [
            ["Batch writes", writeDefinition],
            ["Write tool text", untouchedDefinition],
            ["Historical writes", untouchedDefinition],
          ] as const) {
            const id = crypto.randomUUID();
            await sql`INSERT INTO entities
              (entity_id, organization_id, entity_type, access_entity_id, title, updated_at)
              VALUES (${id}, ${s.org}, 'interface', ${id}, ${name}, ${s.date})`;
            await sql`INSERT INTO interfaces (entity_id, organization_id, current_version)
              VALUES (${id}, ${s.org}, ${name === "Historical writes" ? 2 : 1})`;
            if (name === "Historical writes")
              await sql`INSERT INTO interface_versions
                (organization_id, interface_entity_id, version, definition, actor_entity_id)
                VALUES (${s.org}, ${id}, 1, ${sql.json(writeDefinition)}, ${s.alice})`;
            await sql`INSERT INTO interface_versions
              (organization_id, interface_entity_id, version, definition, actor_entity_id)
              VALUES (${s.org}, ${id}, ${name === "Historical writes" ? 2 : 1},
                ${sql.json(body)}, ${s.alice})`;
            writePages.push(id);
          }
        },
      },
    );

    expect([...(await sql`SELECT name, slug FROM organization ORDER BY slug`)]).toEqual([
      { name: "Upgrade", slug: "upgrade" },
      { name: "Partner", slug: "upgrade-partner" },
    ]);
    expect([
      ...(await sql`SELECT user_id, role FROM member WHERE organization_id = ${s.org}`),
    ]).toEqual([{ user_id: "alice", role: "owner" }]);
    expect(
      await sql`SELECT * FROM organization_apps
      WHERE organization_id = ${s.org} AND app_id = 'tasks' AND enabled`,
    ).toHaveLength(1);
    expect((await sql`SELECT disabled_apps FROM user_agents`)[0]!.disabled_apps).toContain("tasks");
    expect(
      (
        await sql`SELECT assignments FROM notification_workspace_preferences
      WHERE organization_id = ${s.org} AND user_id = 'alice'`
      )[0]!.assignments,
    ).toBe(false);
    const [watch] = await sql`SELECT entity_types, groups, changed_fields FROM agent_subscriptions
      WHERE id = ${typeWatch}`;
    expect(watch).toEqual({
      entity_types: ["company", "task"],
      groups: ["content", "comments"],
      changed_fields: ["title"],
    });
    expect([
      ...(await sql`SELECT variant_id, scope_id FROM object_variant_records
      WHERE entity_id = ${s.task}`),
    ]).toEqual([{ variant_id: taskVariant, scope_id: s.project }]);
    expect([
      ...(await sql`SELECT contact_entity_id, value, normalized_value, is_primary
      FROM contact_identifiers ORDER BY created_at`),
    ]).toEqual([
      {
        contact_entity_id: s.bo,
        value: "Ada@Example.com",
        normalized_value: "ada@example.com",
        is_primary: true,
      },
      {
        contact_entity_id: s.ada,
        value: "JOHN@acme.com",
        normalized_value: "john@acme.com",
        is_primary: true,
      },
      {
        contact_entity_id: s.bo,
        value: "AdaWork@example.com",
        normalized_value: "adawork@example.com",
        is_primary: false,
      },
    ]);
    const headers = await sql`SELECT entity_id, title, archived_at, archived_by_actor_entity_id,
      created_by_actor_entity_id, responsible_actor_entity_id FROM entities`;
    const header = (id: string) => headers.find((row) => row.entity_id === id);
    expect(header(s.project)).toMatchObject({
      title: "Launch",
      archived_at: new Date(s.date),
      archived_by_actor_entity_id: s.bob,
      created_by_actor_entity_id: s.alice,
    });
    expect(header(s.task)).toMatchObject({
      title: "Ship",
      responsible_actor_entity_id: s.bob,
      created_by_actor_entity_id: s.alice,
    });
    expect(header(s.ada)).toMatchObject({
      title: "Ada Park",
      archived_at: new Date(s.date),
      archived_by_actor_entity_id: s.bob,
      created_by_actor_entity_id: s.alice,
    });
    expect(header(s.kept)).toMatchObject({
      title: "Intro call",
      created_by_actor_entity_id: s.alice,
    });
    expect(header(s.company)).toMatchObject({
      title: "Northwind",
      archived_at: new Date(s.date),
      archived_by_actor_entity_id: s.alice,
      responsible_actor_entity_id: null,
      created_by_actor_entity_id: s.alice,
    });
    expect(header(s.calendar)).toMatchObject({
      title: "Work",
      created_by_actor_entity_id: s.alice,
    });
    expect(header(s.event)).toMatchObject({ title: "Review", created_by_actor_entity_id: s.alice });
    expect(header(s.table)).toMatchObject({ title: "Leads", created_by_actor_entity_id: s.alice });
    expect(header(pages[0]!)).toMatchObject({
      title: "Old reads",
      created_by_actor_entity_id: s.alice,
    });

    const activity = await sql`SELECT * FROM entity_activity`;
    const byId = new Map(activity.map((row) => [row.id, row]));
    for (const event of s.taskEvents) {
      // SAFETY: The seed creates these events from Object.keys(taskActions).
      expect(byId.get(event.id)).toMatchObject({
        entity_id: s.task,
        entity_type: "task",
        action: taskActions[event.action as keyof typeof taskActions],
        message_id: event.fromMessage ? s.message : null,
        conversation_id: event.fromMessage ? s.discussion : null,
      });
    }
    const linkEvent = (action: string) =>
      byId.get(s.taskEvents.find((event) => event.action === action)!.id);
    expect(linkEvent("Link added: Is blocked by")?.changed_fields).toEqual(["blocked_by"]);
    expect(linkEvent("Link removed: Relates to")?.changed_fields).toEqual(["related_to"]);
    expect(byId.get(s.contactEvent)).toMatchObject({
      action: "updated",
      changed_fields: ["notes"],
    });
    expect(byId.get(s.tableEvents[0])).toMatchObject({
      entity_id: s.table,
      action: "created",
      changes: { before: null, after: { name: "Leads" } },
    });
    expect(byId.get(s.tableEvents[1])).toMatchObject({
      action: "row_created",
      related_entity_id: s.row,
    });
    expect(byId.get(s.tableEvents[2])?.action).toBe("shared");
    expect(byId.get(s.tableEvents[3])?.action).toBe("unshared");
    expect([
      ...(await sql`SELECT a.id, a.action FROM notifications n JOIN entity_activity a
      ON n.event_key = 'task_activity:' || a.id::text WHERE n.entity_id = ${s.task}`),
    ]).toEqual([
      {
        id: s.taskEvents.find((event) => event.action === "Assignee changed")!.id,
        action: "assignee_changed",
      },
    ]);
    expect([
      ...(await sql`SELECT source_entity_id, target_entity_id FROM entity_links
      WHERE relation_type = 'created_from' ORDER BY source_entity_id`),
    ]).toEqual(
      [
        { source_entity_id: s.task, target_entity_id: s.ada },
        { source_entity_id: s.kept, target_entity_id: s.event },
      ].sort((a, b) => a.source_entity_id.localeCompare(b.source_entity_id)),
    );
    const relatedPair = (left: string, right: string) => {
      const [source_entity_id, target_entity_id] = [left, right].sort();
      return { source_entity_id, target_entity_id };
    };
    expect([
      ...(await sql`SELECT source_entity_id, target_entity_id FROM entity_links
      WHERE relation_type = 'related_to'`),
    ]).toEqual(
      expect.arrayContaining([relatedPair(s.task, s.company), relatedPair(s.kept, s.project)]),
    );
    expect([
      ...(await sql`SELECT entity_id, primary_column_id FROM data_tables ORDER BY entity_id`),
    ]).toEqual(
      [
        { entity_id: s.table, primary_column_id: s.columns[1] },
        { entity_id: s.numbers, primary_column_id: null },
      ].sort((a, b) => a.entity_id.localeCompare(b.entity_id)),
    );
    expect(header(s.row)?.title).toBe("y".repeat(500));
    expect(header(s.blank)?.title).toBe("");

    const ledger = await sql`SELECT * FROM idempotent_requests`;
    const receipt = (requestId: string) => ledger.find((row) => row.request_id === requestId);
    expect(receipt(s.requestIds.table!)).toMatchObject({
      operation: "create_table",
      fingerprint: "tool input",
      entity_id: s.table,
      result: { entityId: s.table },
    });
    expect(receipt(s.requestIds.reply!)).toMatchObject({
      operation: "reply",
      fingerprint: "tool input",
      entity_id: null,
      result: { messageId: s.message },
    });
    expect(receipt(s.requestIds.account!)).toMatchObject({
      operation: "company",
      fingerprint: "domain input",
      entity_id: s.company,
      result: null,
    });
    expect(receipt(s.requestIds.affiliation!)?.operation).toBe("set_contact_affiliation");
    expect(receipt(s.requestIds.interaction!)?.entity_id).toBe(s.kept);
    const requests = await sql`SELECT id, outcome, proposed_action FROM agent_requests`;
    for (const { id, after } of s.receipts) {
      const stored = requests.find((row) => row.id === id)?.outcome;
      expect(stored).toEqual({ status: "executed", receipt: after, result: { kept: true } });
      expect(proposalOutcome.safeParse(stored).success).toBe(true);
    }
    expect(requests.find((row) => row.id === s.companyRequest)).toMatchObject({
      proposed_action: {
        tool: "set_contact_affiliation",
        input: { contactEntityId: s.ada, companyEntityId: s.company },
      },
      outcome: { receipt: { kind: "record", entityType: "company", entityId: s.company } },
    });
    expect(requests.find((row) => row.id === s.mergedRequest)).toMatchObject({
      proposed_action: { input: { entityId: s.kept } },
      outcome: { receipt: { entityId: s.kept, deleted: true } },
    });
    expect([
      ...(await sql`SELECT turn_id, conversation_id, message_id FROM agent_turn_source_messages`),
    ]).toEqual([{ turn_id: s.turn, conversation_id: s.discussion, message_id: s.message }]);
    expect([
      ...(await sql`SELECT id, kind, subject_entity_id FROM messaging_conversations
      WHERE id <> ${channel} ORDER BY name`),
    ]).toEqual([
      { id: s.discussion, kind: "discussion", subject_entity_id: s.task },
      { id: s.group, kind: "group", subject_entity_id: null },
    ]);
    expect([...(await sql`SELECT * FROM entity_attachments`)]).toEqual([
      {
        id: s.attachment,
        file_organization_id: s.org,
        file_id: s.file,
        file_purpose: "file",
        added_by_actor_entity_id: s.alice,
        position: 3,
        created_at: new Date(s.date),
        organization_id: s.org,
        entity_id: s.task,
      },
    ]);
    expect([
      ...(await sql`SELECT entity_id FROM entity_grants WHERE entity_id = ${s.company}`),
    ]).toEqual([]);
    expect([...(await sql`SELECT entity_id, entity_type FROM companies`)]).toEqual([
      { entity_id: s.company, entity_type: "company" },
    ]);
    expect([
      ...(await sql`SELECT company_entity_id, contact_entity_id FROM contact_affiliations`),
    ]).toEqual([{ company_entity_id: s.company, contact_entity_id: s.ada }]);
    expect([...(await sql`SELECT entity_id FROM contact_interactions ORDER BY entity_id`)]).toEqual(
      [s.kept, s.single].sort().map((entity_id) => ({ entity_id })),
    );
    const participants =
      await sql`SELECT interaction_entity_id, contact_entity_id FROM interaction_participants`;
    expect([...participants]).toEqual(
      expect.arrayContaining([
        { interaction_entity_id: s.kept, contact_entity_id: s.ada },
        { interaction_entity_id: s.kept, contact_entity_id: s.bo },
        { interaction_entity_id: s.single, contact_entity_id: s.cy },
      ]),
    );
    expect(participants).toHaveLength(3);
    expect([
      ...(await sql`SELECT entity_id FROM entities WHERE entity_type = 'contact_interaction'
      AND access_entity_id <> entity_id`),
    ]).toEqual([]);
    expect(
      activity
        .filter((row) => row.action === "interaction_created")
        .map((row) => row.related_entity_id),
    ).toEqual([s.kept]);
    expect([
      ...(await sql`SELECT entity_id, entity_type FROM message_entity_references ORDER BY entity_id`),
    ]).toEqual(
      [
        { entity_id: s.kept, entity_type: "contact_interaction" },
        { entity_id: s.company, entity_type: "company" },
      ].sort((a, b) => a.entity_id.localeCompare(b.entity_id)),
    );
    expect([
      ...(await sql`SELECT entity_id FROM notifications WHERE event_key = 'interaction'`),
    ]).toEqual([{ entity_id: s.kept }]);
    expect([...(await sql`SELECT entity_id FROM entities WHERE entity_id = ${s.copy}`)]).toEqual(
      [],
    );

    const versions = await sql`SELECT definition FROM interface_versions
      WHERE interface_entity_id = ${pages[0]!} ORDER BY version`;
    expect(versions).toHaveLength(2);
    expect(versions[0]!.definition).toEqual(oldDefinition);
    const scripts = versions[1]!.definition.scripts;
    expect(scripts.load.split("\n").slice(0, 4)).toEqual(load.split("\n").slice(0, 4));
    const substrate = {
      get_record: async (input: { recordId: string }) => {
        return { detail: { id: input.recordId } };
      },
      list_activity: async (input: { recordId: string; limit: number }) => input,
    };
    const input = {
      projectId: s.project,
      entityId: s.company,
      tableId: s.table,
      rowId: s.row,
      interfaceId: pages[0],
      eventId: s.event,
    };
    const run = async (
      body: string,
      value: typeof input | { entityId: string; recordId?: string; limit: number },
    ) => {
      const result: unknown = runInNewContext(`(async () => { ${body}\n })()`, {
        substrate,
        state: { taskId: s.task },
        input: value,
      });
      return result;
    };
    expect(await run(scripts.load, input)).toEqual({
      task: { id: s.task },
      project: { id: s.project },
      account: { id: s.company },
      contact: { id: s.company },
      company: { id: s.company },
      interaction: { id: s.company },
      table: { id: s.table },
      view: { id: pages[0] },
      event: { id: s.event },
    });
    expect(await run(scripts.actions.refresh, input)).toEqual({ id: s.row });
    expect(await run(scripts.actions.history, { entityId: s.task, limit: 5 })).toEqual({
      recordId: s.task,
      limit: 5,
    });
    expect(
      await run(scripts.actions.history, { entityId: s.task, recordId: s.project, limit: 10 }),
    ).toEqual({ recordId: s.project, limit: 10 });
    expect([
      ...(await sql`SELECT current_version FROM interfaces WHERE entity_id = ${pages[0]!}`),
    ]).toEqual([{ current_version: 2 }]);
    expect([
      ...(await sql`SELECT current_version FROM interfaces WHERE entity_id = ${pages[1]!}`),
    ]).toEqual([{ current_version: 1 }]);
    expect([
      ...(await sql`SELECT definition FROM interface_versions WHERE interface_entity_id = ${pages[1]!}`),
    ]).toEqual([{ definition }]);
    expect([
      ...(await sql`SELECT definition->'scripts'->>'load' AS load FROM interface_versions
      WHERE interface_entity_id = ${pages[2]!} ORDER BY version`),
    ]).toEqual([
      { load: "return substrate.create_crm_account(input)" },
      { load: "return substrate.create_company(input)" },
      {
        load: "return (({ requestId, ...record }) => substrate.create_companies({ requestId, records: [record] }).then(result => result.records[0].detail))(input)",
      },
    ]);

    const writeVersions =
      await sql`SELECT version, definition, actor_entity_id FROM interface_versions
      WHERE interface_entity_id = ${writePages[0]!} ORDER BY version`;
    expect(writeVersions).toHaveLength(2);
    expect(writeVersions[0]).toMatchObject({
      version: 1,
      definition: writeDefinition,
      actor_entity_id: s.alice,
    });
    expect(writeVersions[1]).toMatchObject({
      version: 2,
      actor_entity_id: s.alice,
      definition: { spec: definition.spec },
    });
    expect(writeVersions[1]!.definition.scripts.load).toBe(
      "return (({ requestId, ...record }) => substrate.create_projects({ requestId, records: [record] }).then(result => result.records[0].detail))(input)",
    );
    expect([
      ...(await sql`SELECT current_version FROM interfaces WHERE entity_id = ${writePages[0]!}`),
    ]).toEqual([{ current_version: 2 }]);

    const migratedActions = writeVersions[1]!.definition.scripts.actions;
    for (const [action, tool] of [
      ["createCompany", "create_companies"],
      ["createContact", "create_contacts"],
      ["createInteraction", "create_interactions"],
      ["createProject", "create_projects"],
    ] as const) {
      expect(migratedActions[action]).toBe(
        `return (({ requestId, ...record }) => substrate.${tool}({ requestId, records: [record] }).then(result => result.records[0].detail))(input)`,
      );
    }
    expect(migratedActions.createTask).toBe(
      "return (({ requestId, ...record }) => substrate.create_tasks({ requestId, records: [record] }).then(result => result.records[0].detail))({ ...input, title: ['Nested', 'task'].join(' ') })",
    );
    for (const [action, tool] of [
      ["updateCompany", "update_companies"],
      ["updateContact", "update_contacts"],
      ["updateInteraction", "update_interactions"],
    ] as const) {
      expect(migratedActions[action]).toBe(
        `return (({ requestId, entityId, ...changes }) => substrate.${tool}({ requestId, updates: [{ recordId: entityId, changes }] }).then(result => result.records[0].detail))(input)`,
      );
    }
    for (const [action, tool, field] of [
      ["updateProject", "update_projects", "projectId"],
      ["updateTask", "update_tasks", "taskId"],
    ] as const) {
      expect(migratedActions[action]).toBe(
        `return (({ requestId, ${field}, changes }) => substrate.${tool}({ requestId, updates: [{ recordId: ${field}, changes }] }).then(result => result.records[0].detail))(input)`,
      );
    }
    expect(migratedActions.updateTasks).toBe(
      "return (({ requestId, updates }) => substrate.update_tasks({ requestId, updates: updates.map(({ taskId, changes }) => ({ recordId: taskId, changes })) }).then(result => ({ tasks: result.records.map(record => record.detail) })))(input)",
    );
    expect(migratedActions.archive).toBe(
      "return (({ requestId, recordId, archived }) => substrate.get_record({ recordId }).then(record => substrate.archive_records({ requestId, recordIds: [recordId], archived }).then(result => ({ recordId, type: record.type, archived: result.archived }))))(input)",
    );
    expect(migratedActions.listTables).toBe(
      "return ((input = {}) => substrate.list_tables(input).then(result => ({ tables: result.items })))(input)",
    );
    expect(migratedActions.listTablesDefault).toBe(
      "return ((input = {}) => substrate.list_tables(input).then(result => ({ tables: result.items })))()",
    );
    expect(migratedActions.queryRows).toBe(
      "return ((input) => substrate.query_table_rows(input).then(({ items, ...page }) => ({ rows: items, ...page })))(input)",
    );
    expect(migratedActions.responsible).toBe(
      "return (({ after, ...input } = {}) => substrate.list_responsible_records({ ...input, cursor: after }))(input)",
    );
    for (const [action, tool] of [
      ["contacts", "list_contacts"],
      ["companies", "list_companies"],
    ] as const)
      expect(migratedActions[action]).toBe(
        `return (({ search, ...input } = {}) => substrate.${tool}({ ...input, query: search }))(input)`,
      );
    expect(migratedActions.interactions).toBe(
      "return (({ entityId, search, ...input } = {}) => substrate.list_interactions({ ...input, recordId: entityId, query: search }))(input)",
    );
    for (const [index, currentVersion] of [
      [1, 1],
      [2, 2],
    ] as const) {
      expect([
        ...(await sql`SELECT current_version, updated_at FROM interfaces
          JOIN entities USING (organization_id, entity_id) WHERE entity_id = ${writePages[index]!}`),
      ]).toEqual([{ current_version: currentVersion, updated_at: new Date(s.date) }]);
      expect([
        ...(await sql`SELECT version, definition FROM interface_versions
          WHERE interface_entity_id = ${writePages[index]!} ORDER BY version`),
      ]).toEqual(
        index === 1
          ? [{ version: 1, definition: untouchedDefinition }]
          : [
              { version: 1, definition: writeDefinition },
              { version: 2, definition: untouchedDefinition },
            ],
      );
    }

    expect([
      ...(await sql`SELECT event_entity_id, normalized_email FROM calendar_event_attendees`),
    ]).toEqual([{ event_entity_id: s.event, normalized_email: "ada@example.com" }]);
    expect([...(await sql`SELECT row_entity_id, actor_entity_id FROM table_row_actors`)]).toEqual([
      { row_entity_id: s.row, actor_entity_id: s.alice },
    ]);
    expect([
      ...(await sql`SELECT row_entity_id, referenced_entity_id FROM table_row_references`),
    ]).toEqual([{ row_entity_id: s.row, referenced_entity_id: s.company }]);
    expect([
      ...(await sql`SELECT conversation_id, organization_id, disconnected_at FROM messaging_connections`),
    ]).toEqual([{ conversation_id: channel, organization_id: partner, disconnected_at: null }]);
    expect([
      ...(await sql`SELECT approval FROM organization_connections WHERE partner_organization_id = ${partner}`),
    ]).toEqual([{ approval: "active" }]);
    // Each table whose primary key changed now has the composite key and no id column.
    expect([
      ...(await sql`SELECT c.conrelid::regclass::text AS table, array_to_string(array_agg(a.attname
        ORDER BY array_position(c.conkey, a.attnum)), ',') AS key
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
      WHERE c.contype = 'p' AND c.conrelid::regclass::text IN ('agent_turn_source_messages',
        'calendar_event_attendees', 'table_row_actors',
        'table_row_references', 'interface_versions')
        AND NOT EXISTS (SELECT 1 FROM pg_attribute old
          WHERE old.attrelid = c.conrelid AND old.attname = 'id' AND NOT old.attisdropped)
      GROUP BY c.conrelid ORDER BY 1`),
    ]).toEqual([
      { table: "agent_turn_source_messages", key: "turn_id,message_id" },
      {
        table: "calendar_event_attendees",
        key: "organization_id,event_entity_id,normalized_email",
      },
      { table: "interface_versions", key: "organization_id,interface_entity_id,version" },
      {
        table: "table_row_actors",
        key: "organization_id,row_entity_id,column_id,actor_entity_id",
      },
      {
        table: "table_row_references",
        key: "organization_id,row_entity_id,column_id,referenced_entity_id",
      },
    ]);
    expect([
      ...(await sql`SELECT scope_entity_id, status, instructions FROM agent_subscriptions
        WHERE id = ${subscription}`),
    ]).toEqual([{ scope_entity_id: s.task, status: "active", instructions: "Watch it." }]);
    expect([
      ...(await sql`SELECT column_name FROM information_schema.columns
        WHERE table_name = 'agent_subscriptions' AND column_name IN ('noise_since', 'level')`),
    ]).toEqual([]);
    expect([
      ...(await sql`SELECT indexdef FROM pg_indexes
        WHERE indexname = 'entities_organization_access_idx'`),
    ]).toEqual([
      {
        indexdef:
          "CREATE INDEX entities_organization_access_idx ON public.entities USING btree (organization_id, access_entity_id, entity_type)",
      },
    ]);
  }, "0098_breezy_skreet");
}, 60_000);
