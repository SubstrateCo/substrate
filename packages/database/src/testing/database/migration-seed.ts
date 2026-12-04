import type postgres from "postgres";

export const taskActions = {
  "Task created": "created",
  "Status changed": "status_changed",
  "Assignee changed": "assignee_changed",
  "Title changed": "title_changed",
  "Description changed": "description_changed",
  "Priority changed": "priority_changed",
  "Due date changed": "due_date_changed",
  "Parent changed": "parent_changed",
  "Project changed": "project_changed",
  "Discussion linked": "discussion_linked",
  "Discussion unlinked": "discussion_unlinked",
  "Created from a discussion": "created_from_message",
  "Link added: Is blocked by": "link_added",
  "Link removed: Relates to": "link_removed",
};

export async function seedMigrationUpgrade(sql: postgres.Sql) {
  const org = "upgrade";
  const date = "2026-11-01T10:00:00.000Z";
  const entity = async (type: string, container?: string) => {
    const id = crypto.randomUUID();
    await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, created_at)
      VALUES (${id}, ${org}, ${type}, ${container ?? id}, ${date})`;
    return id;
  };
  await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, 'Upgrade', 'upgrade')`;
  await sql`INSERT INTO "user" (id, name, email) VALUES
    ('alice', 'Alice', 'alice@example.com'), ('bob', 'Bob', 'bob@example.com')`;
  const alice = await entity("actor");
  const bob = await entity("actor");
  await sql`INSERT INTO actors (entity_id, organization_id, type, user_id) VALUES
    (${alice}, ${org}, 'human', 'alice'), (${bob}, ${org}, 'human', 'bob')`;
  const agentId = crypto.randomUUID();
  await sql`INSERT INTO user_agents (id, user_id, name, instructions, harness, avatar_code)
    VALUES (${agentId}, 'alice', 'Agent', '', 'claude', '100000')`;
  const agent = await entity("actor");
  await sql`INSERT INTO actors (entity_id, organization_id, type, user_agent_id)
    VALUES (${agent}, ${org}, 'agent', ${agentId})`;
  const project = await entity("project");
  await sql`INSERT INTO projects (entity_id, organization_id, name, archived_at, archived_by_actor_entity_id)
    VALUES (${project}, ${org}, 'Launch', ${date}, ${bob})`;
  await sql`INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
    VALUES (${org}, ${project}, ${alice}, 'owner')`;
  const task = await entity("task", project);
  await sql`INSERT INTO tasks (entity_id, organization_id, project_entity_id, title, assignee_actor_entity_id)
    VALUES (${task}, ${org}, ${project}, 'Ship', ${bob})`;
  const contacts: string[] = [];
  for (const name of ["Ada Park", "Bo", "Cy"]) {
    const id = await entity("contact");
    await sql`INSERT INTO contacts (entity_id, organization_id, display_name, archived_at)
      VALUES (${id}, ${org}, ${name}, ${name === "Ada Park" ? date : null})`;
    contacts.push(id);
  }
  const ada = contacts[0]!;
  const bo = contacts[1]!;
  const cy = contacts[2]!;
  for (const [contact, value, primary, date] of [
    [ada, "John@acme.com", false, "2026-01-01"],
    [ada, "JOHN@acme.com", true, "2026-02-01"],
    [ada, "john@ACME.com", false, "2026-03-01"],
    [bo, "Ada@Example.com", true, "2026-01-01"],
    [bo, "AdaWork@example.com", false, "2026-04-01"],
  ] as const) {
    const normalized =
      value.slice(0, value.indexOf("@")) + value.slice(value.indexOf("@")).toLowerCase();
    await sql`INSERT INTO contact_identifiers
      (organization_id, contact_entity_id, type, value, normalized_value, is_primary, created_at)
      VALUES (${org}, ${contact}, 'email', ${value}, ${normalized}, ${primary}, ${date})`;
  }
  const company = await entity("account");
  await sql`INSERT INTO crm_accounts
    (entity_id, organization_id, entity_type, name, owner_actor_entity_id, archived_at)
    VALUES (${company}, ${org}, 'account', 'Northwind', ${alice}, ${date})`;
  await sql`INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
    VALUES (${org}, ${company}, ${alice}, 'owner'), (${org}, ${company}, ${bob}, 'view')`;
  await sql`INSERT INTO crm_affiliations (organization_id, contact_entity_id, account_entity_id)
    VALUES (${org}, ${ada}, ${company})`;
  const stage = crypto.randomUUID();
  await sql`INSERT INTO crm_stages (id, organization_id, name, position)
    VALUES (${stage}, ${org}, 'New', 0)`;
  const deal = await entity("deal");
  await sql`INSERT INTO crm_deals
    (entity_id, organization_id, entity_type, title, account_entity_id, owner_actor_entity_id, stage_id)
    VALUES (${deal}, ${org}, 'deal', 'Renewal', ${company}, ${bob}, ${stage})`;
  const discussion = crypto.randomUUID();
  const group = crypto.randomUUID();
  await sql`INSERT INTO messaging_conversations
    (id, organization_id, kind, private, created_by, task_entity_id, name)
    VALUES (${discussion}, ${org}, 'group', true, 'alice', ${task}, 'discussion'),
      (${group}, ${org}, 'group', true, 'alice', NULL, 'group')`;
  await sql`INSERT INTO messaging_participants
    (conversation_id, organization_id, actor_entity_id, actor_type)
    VALUES (${discussion}, ${org}, ${alice}, 'human'), (${group}, ${org}, ${alice}, 'human')`;
  const message = crypto.randomUUID();
  const wrongConversationMessage = crypto.randomUUID();
  await sql`INSERT INTO messaging_messages
    (id, conversation_id, author_actor_entity_id, author_organization_id, body)
    VALUES (${message}, ${discussion}, ${alice}, ${org}, 'Plan'),
      (${wrongConversationMessage}, ${group}, ${alice}, ${org}, 'Other')`;
  const session = crypto.randomUUID();
  const turn = crypto.randomUUID();
  await sql`INSERT INTO agent_sessions
    (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id, key, kind)
    VALUES (${session}, ${org}, ${agentId}, ${agent}, 'alice', 'upgrade', 'interactive')`;
  const sources = [message, wrongConversationMessage, crypto.randomUUID(), message].map(
    (messageId) => ({ messageId, conversationId: discussion, threadId: null, createdAt: date }),
  );
  await sql`INSERT INTO agent_turns
    (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id, session_id,
      folder_key, kind, source_messages)
    VALUES (${turn}, ${org}, ${agentId}, ${agent}, 'alice', ${session}, 'upgrade', 'interactive',
      ${sql.json(sources)})`;
  const request = async (
    receipt: postgres.JSONValue,
    action: { tool: string; input: Record<string, string> } = {
      tool: "delete_interaction",
      input: { entityId: task },
    },
  ) => {
    const id = crypto.randomUUID();
    await sql`INSERT INTO agent_requests
      (id, organization_id, user_agent_id, owner_user_id, agent_actor_entity_id, session_key,
        turn_id, kind, mode, payload, proposed_action, action_hash, outcome)
      VALUES (${id}, ${org}, ${agentId}, 'alice', ${agent}, 'upgrade', ${turn}, 'proposal', 'async',
        '{}', ${sql.json(action)}, 'old-hash',
        ${sql.json({ status: "executed", receipt, result: { kept: true } })})`;
    return id;
  };
  const receiptCases: [postgres.JSONValue, postgres.JSONValue][] = [
    [
      { kind: "task", id: task, projectId: project },
      { kind: "record", entityType: "task", entityId: task },
    ],
    [
      { kind: "project", id: project },
      { kind: "record", entityType: "project", entityId: project },
    ],
    [
      { kind: "contact", id: ada },
      { kind: "record", entityType: "contact", entityId: ada },
    ],
    [
      { kind: "crm", entityType: "deal", id: deal },
      { kind: "record", entityType: "deal", entityId: deal },
    ],
    [
      { kind: "deleted", entityType: "contact_interaction", id: task },
      { kind: "record", entityType: "contact_interaction", entityId: task, deleted: true },
    ],
    [
      { kind: "message", id: message, conversationId: discussion, threadId: null },
      { kind: "message", id: message, conversationId: discussion, threadId: null },
    ],
    [
      { kind: "done", tool: "share_table" },
      { kind: "done", tool: "share_table" },
    ],
  ];
  const receipts = [];
  for (const [before, after] of receiptCases) receipts.push({ id: await request(before), after });
  const companyRequest = await request(
    { kind: "crm", entityType: "account", id: company },
    {
      tool: "set_crm_affiliation",
      input: { contactEntityId: ada, accountEntityId: company },
    },
  );
  const taskEvents = [];
  for (const action of Object.keys(taskActions)) {
    const id = crypto.randomUUID();
    const fromMessage = action.startsWith("Discussion") || action.startsWith("Created");
    await sql`INSERT INTO task_activity
      (id, organization_id, task_entity_id, actor_entity_id, action, source_message_id, created_at)
      VALUES (${id}, ${org}, ${task}, ${alice}, ${action}, ${fromMessage ? message : null}, ${date})`;
    taskEvents.push({ id, action, fromMessage });
  }
  const assignment = taskEvents.find((event) => event.action === "Assignee changed")!;
  await sql`INSERT INTO notifications
    (organization_id, recipient_actor_entity_id, kind, event_key, entity_id)
    VALUES (${org}, ${bob}, 'assignment', ${`task_activity:${assignment.id}`}, ${task})`;
  for (const [id, type] of [
    [ada, "contact"],
    [company, "account"],
    [deal, "deal"],
  ] as const)
    await sql`INSERT INTO record_activity_events
      (organization_id, entity_id, entity_type, actor_entity_id, action, created_at)
      VALUES (${org}, ${id}, ${type}, ${alice}, 'created', ${date})`;
  await sql`INSERT INTO record_activity_events
    (organization_id, entity_id, entity_type, actor_entity_id, action)
    VALUES (${org}, ${ada}, 'contact', ${bob}, 'archived')`;
  const contactEvent = crypto.randomUUID();
  await sql`INSERT INTO record_activity_events
    (id, organization_id, entity_id, entity_type, actor_entity_id, action, changed_fields)
    VALUES (${contactEvent}, ${org}, ${ada}, 'contact', ${alice}, 'updated', '["notes"]'),
      (${crypto.randomUUID()}, ${org}, ${deal}, 'deal', ${alice}, 'updated', '["title","account","amount"]')`;
  const table = await entity("table");
  const numbers = await entity("table");
  await sql`INSERT INTO data_tables (entity_id, organization_id, name)
    VALUES (${table}, ${org}, 'Leads'), (${numbers}, ${org}, 'Numbers')`;
  const columns = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  for (const [position, id] of columns.entries())
    await sql`INSERT INTO table_columns (id, organization_id, table_entity_id, position, definition)
      VALUES (${id!}, ${org}, ${table}, ${position},
        ${sql.json({ id, name: position === 0 ? "Count" : "Text", type: position === 0 ? "number" : "text" })})`;
  await sql`INSERT INTO table_columns (id, organization_id, table_entity_id, position, definition)
    VALUES (${columns[0]!}, ${org}, ${numbers}, 0, '{"type":"number","name":"Count"}')`;
  const row = await entity("table_row", table);
  const blank = await entity("table_row", table);
  await sql`INSERT INTO table_rows (entity_id, organization_id, table_entity_id, values)
    VALUES (${row}, ${org}, ${table}, ${sql.json({ [columns[1]!]: `  ${"y".repeat(600)} `, [columns[2]!]: "No" })}),
      (${blank}, ${org}, ${table}, ${sql.json({ [columns[2]!]: "No name" })})`;
  const tableEvents = [];
  for (const [action, rowId, after] of [
    ["create_table", null, { name: "Leads" }],
    ["create_row", row, {}],
    ["share_table", null, { level: "view" }],
    ["share_table", null, { level: null }],
  ] as const) {
    const id = crypto.randomUUID();
    await sql`INSERT INTO table_activity
      (id, organization_id, table_entity_id, row_entity_id, actor_entity_id, action, request_id, changes)
      VALUES (${id}, ${org}, ${table}, ${rowId}, ${alice}, ${action}, ${crypto.randomUUID()},
        ${sql.json({ before: null, after })})`;
    tableEvents.push(id);
  }
  const file = crypto.randomUUID();
  const attachment = crypto.randomUUID();
  await sql`INSERT INTO stored_files
    (id, organization_id, uploaded_by, purpose, filename, content_type, size, object_key, sha256)
    VALUES (${file}, ${org}, 'alice', 'file', 'plan.txt', 'text/plain', 4, 'plan', ${"a".repeat(64)})`;
  await sql`INSERT INTO task_attachments
    (id, file_organization_id, file_id, added_by_actor_entity_id, position, created_at, organization_id, task_entity_id)
    VALUES (${attachment}, ${org}, ${file}, ${alice}, 3, ${date}, ${org}, ${task})`;
  const calendar = await entity("calendar");
  const event = await entity("calendar_event", calendar);
  await sql`INSERT INTO calendars
    (entity_id, organization_id, entity_type, owner_actor_entity_id, owner_user_id, provider,
      provider_calendar_id, name, interactions_from, sync_window_start)
    VALUES (${calendar}, ${org}, 'calendar', ${alice}, 'alice', 'google', 'primary', 'Work', ${date}, ${date})`;
  await sql`INSERT INTO calendar_events
    (entity_id, organization_id, entity_type, calendar_entity_id, provider_event_id, kind, status,
      title, starts_at, ends_at, sync_generation)
    VALUES (${event}, ${org}, 'calendar_event', ${calendar}, 'review', 'default', 'confirmed',
      'Review', ${date}, '2026-11-01T11:00:00Z', 1)`;
  const interactions = [];
  for (const [contact, source] of [
    [ada, "ical:review"],
    [bo, "ical:review"],
    [cy, null],
  ] as const) {
    const id = await entity("contact_interaction", contact);
    await sql`INSERT INTO contact_interactions
      (entity_id, organization_id, entity_type, contact_entity_id, kind, occurred_at, summary,
        origin, source_key, created_by_actor_entity_id)
      VALUES (${id}, ${org}, 'contact_interaction', ${contact}, 'meeting', ${date},
        E'  Intro call  \\nWe talked about pricing.', ${source ? "calendar_event" : "manual"}, ${source}, ${alice})`;
    interactions.push(id);
  }
  const sortedCopies = interactions.slice(0, 2).sort();
  const kept = sortedCopies[0]!;
  const copy = sortedCopies[1]!;
  const single = interactions[2]!;
  const link = async (left: string, right: string, createdAt = date) => {
    const sorted = [left, right].sort();
    const source = sorted[0]!;
    const target = sorted[1]!;
    await sql`INSERT INTO entity_links
      (organization_id, source_entity_id, target_entity_id, relation_type, created_by_actor_entity_id, created_at)
      VALUES (${org}, ${source}, ${target}, 'related_to', ${alice}, ${createdAt})`;
  };
  await link(task, ada);
  await link(task, company, "2026-11-02T10:00:00Z");
  await link(copy, event);
  await link(copy, project);
  await sql`INSERT INTO record_activity_events
    (organization_id, entity_id, entity_type, actor_entity_id, action, related_entity_id)
    VALUES (${org}, ${bo}, 'contact', ${alice}, 'interaction_created', ${copy})`;
  await sql`INSERT INTO message_entity_references
    (organization_id, conversation_id, message_id, entity_id, entity_type, purpose, created_by_actor_entity_id)
    VALUES (${org}, ${discussion}, ${message}, ${copy}, 'contact_interaction', 'association', ${alice}),
      (${org}, ${discussion}, ${message}, ${company}, 'account', 'association', ${alice})`;
  await sql`INSERT INTO notifications
    (organization_id, recipient_actor_entity_id, kind, event_key, entity_id)
    VALUES (${org}, ${alice}, 'assignment', 'interaction', ${copy})`;
  const requestIds = Object.fromEntries(
    ["reply", "table", "account", "affiliation", "followUp", "interaction"].map((key) => [
      key,
      crypto.randomUUID(),
    ]),
  );
  for (const [operation, requestId, entityId] of [
    ["create_table", requestIds.table!, table],
    ["account", requestIds.account!, company],
    ["set_crm_affiliation", requestIds.affiliation!, company],
    ["crm_follow_up", requestIds.followUp!, task],
    ["create_interaction", requestIds.interaction!, copy],
  ])
    await sql`INSERT INTO idempotent_requests
    (organization_id, actor_entity_id, operation, request_id, fingerprint, entity_id)
    VALUES (${org}, ${agent}, ${operation!}, ${requestId!}, 'domain input', ${entityId!})`;
  for (const [tool, requestId, result, attempt] of [
    ["reply", requestIds.reply!, { messageId: message }, 2],
    ["create_table", requestIds.table!, { entityId: table }, 1],
  ] as const)
    await sql`INSERT INTO agent_tool_requests
    (organization_id, actor_entity_id, tool, request_id, fingerprint, result, turn_id, attempt)
    VALUES (${org}, ${agent}, ${tool}, ${requestId}, 'tool input', ${sql.json(result)}, ${turn}, ${attempt})`;
  const mergedRequest = await request(
    { kind: "deleted", entityType: "contact_interaction", id: copy },
    { tool: "delete_interaction", input: { entityId: copy } },
  );
  return {
    org,
    date,
    alice,
    bob,
    ada,
    bo,
    cy,
    project,
    task,
    company,
    deal,
    calendar,
    event,
    discussion,
    group,
    message,
    turn,
    receipts,
    companyRequest,
    taskEvents,
    contactEvent,
    table,
    numbers,
    columns,
    row,
    blank,
    tableEvents,
    file,
    attachment,
    kept,
    copy,
    single,
    requestIds,
    mergedRequest,
    entity,
  };
}
