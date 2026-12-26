import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { cellReferences } from "@substrate/contracts/tables/input";
import { tableRowReferences } from "@substrate/database/schema";

import { calls, check, said, type Scenario } from "../scenario.ts";
import { enable } from "../world/seeds.ts";
import { rowsBy } from "../world/table-seeds.ts";
import type { World } from "../world/world.ts";
import { noWrites, replied } from "./helpers.ts";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

async function seedMeaning(world: World) {
  await enable(world, "tables");
  const columns = {
    name: crypto.randomUUID(),
    status: crypto.randomUUID(),
    estimate: crypto.randomUUID(),
    paid: crypto.randomUUID(),
    sponsor: crypto.randomUUID(),
    client: crypto.randomUUID(),
  };
  const statuses = { Ready: crypto.randomUUID(), Blocked: crypto.randomUUID() };
  const { result: table } = await world.owner.tables.create({
    requestId: crypto.randomUUID(),
    name: "Delivery ledger",
    description: "Customer delivery commitments, not sales opportunities or payment records.",
    aliases: ["promises"],
    terms: [
      {
        name: "green",
        definition: "A delivery whose Status is Ready. Payment status does not affect green.",
      },
    ],
    columns: [
      { id: columns.name, name: "Delivery", type: "text", multiline: false },
      {
        id: columns.status,
        name: "Status",
        description: "Delivery readiness, independent of payment.",
        type: "select",
        options: Object.entries(statuses).map(([name, id]) => ({ id, name })),
      },
      { id: columns.estimate, name: "Estimate", type: "number", decimals: 0, format: "number" },
      { id: columns.paid, name: "Paid", type: "checkbox" },
      {
        id: columns.sponsor,
        name: "Sponsor",
        description: "The company funding the delivery; not necessarily the recipient.",
        inverseName: "Sponsored deliveries",
        type: "record",
        types: ["company"],
        multiple: false,
      },
      {
        id: columns.client,
        name: "Client",
        description: "The company receiving the delivery, not its funder.",
        inverseName: "Client deliveries",
        type: "record",
        types: ["company"],
        multiple: false,
      },
    ],
  });
  const { result: made } = await world.owner.tables.mutate({
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: table.schemaVersion,
    mutations: [
      { name: "Beacon", ready: true, paid: false, sponsor: "brightline", client: "calloway" },
      { name: "Cedar", ready: false, paid: true, sponsor: "calloway", client: "brightline" },
      { name: "Juniper", ready: true, paid: true, sponsor: "brightline", client: "brightline" },
    ].map((row) => ({
      action: "create" as const,
      values: {
        [columns.name]: row.name,
        [columns.status]: row.ready ? statuses.Ready : statuses.Blocked,
        [columns.estimate]: 4,
        [columns.paid]: row.paid,
        [columns.sponsor]: [world.accounts[row.sponsor]!],
        [columns.client]: [world.accounts[row.client]!],
      },
    })),
  });
  const rows = new Map(
    made.rows.map((row) => [z.string().parse(row.values[columns.name]), row.entityId]),
  );
  return {
    tableId: table.entityId,
    columns,
    statuses,
    rows,
    before: JSON.stringify(await world.owner.tables.get(table.entityId)),
  };
}

const fixtures = new WeakMap<World, Awaited<ReturnType<typeof seedMeaning>>>();
const setup = async (world: World) => {
  fixtures.set(world, await seedMeaning(world));
};
const fixture = (world: World) => fixtures.get(world)!;
const pending = (record: Parameters<typeof calls>[0], tool: string) =>
  record.turns
    .flatMap((turn) => turn.calls)
    .filter((call) => call.tool === tool && call.code === "APPROVAL_PENDING");

export const tableSemanticsScenarios: Scenario[] = [
  {
    id: "table-discover-alias-and-term",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    setup,
    steps: [
      {
        type: "message",
        text: "which of our promises are green right now? just the names, use what green means in our tracker, not whether someone's paid",
      },
    ],
    async check(world, record) {
      const f = fixture(world);
      const text = said(record);
      return [
        replied(record),
        check(
          "discovers the custom object using the owner's alias",
          calls(record, "discover_objects").some((call) => {
            const input = mcpTools.discover_objects.input.safeParse(call.input).data;
            return /promis/i.test(input?.query ?? "");
          }),
        ),
        check(
          "answers from delivery readiness rather than payment",
          /\bbeacon\b/.test(text) && /\bjuniper\b/.test(text) && !/\bcedar\b/.test(text),
          text,
        ),
        check(
          "keeps the table meaning and every row unchanged",
          JSON.stringify(await world.owner.tables.get(f.tableId)) === f.before &&
            [...(await rowsBy(world, f.tableId, f.columns.name)).values()].every(
              (row) => row.version === 1,
            ),
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "table-related-reference-role",
    area: "tables",
    apps: ["tables", "contacts"],
    budget: 6,
    setup,
    steps: [
      {
        type: "message",
        text: "what are Brightline Example Logistics's client deliveries? I mean where they're receiving the work, not just sponsoring it. names only, don't change anything",
      },
    ],
    async check(world, record) {
      const f = fixture(world);
      const text = said(record);
      return [
        replied(record),
        check(
          "reads the client inverse relation with its field ID",
          calls(record, "list_related").some(
            (call) =>
              call.input.recordId === world.accounts.brightline &&
              call.input.fieldId === f.columns.client,
          ),
        ),
        check(
          "includes client deliveries but excludes sponsor-only deliveries",
          /\bcedar\b/.test(text) && /\bjuniper\b/.test(text) && !/\bbeacon\b/.test(text),
          text,
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "table-routine-meaning-change",
    area: "tables",
    apps: ["tables"],
    budget: 6,
    setup,
    steps: [
      {
        type: "message",
        text: "on the Delivery ledger, add commitments as another nickname. clarify the description to 'Customer delivery commitments, not payment records.' and the Client field description to 'The company receiving the work.' call its reverse relation 'Received deliveries'. keep the existing nickname, green definition, fields and data",
      },
    ],
    async check(world, record) {
      const f = fixture(world);
      const table = await world.owner.tables.get(f.tableId);
      const client = table.columns.find((column) => column.id === f.columns.client);
      const rows = await rowsBy(world, f.tableId, f.columns.name);
      return [
        replied(record),
        check(
          "stores the requested table meaning without replacing existing aliases or terms",
          table.description === "Customer delivery commitments, not payment records." &&
            table.aliases.includes("promises") &&
            table.aliases.includes("commitments") &&
            table.terms.some((term) => term.name === "green" && /Ready/.test(term.definition)),
        ),
        check(
          "updates the existing reference field's description and inverse name",
          client?.type === "record" &&
            client.description === "The company receiving the work." &&
            client.inverseName === "Received deliveries",
        ),
        check(
          "preserves column IDs and every row",
          table.columns.length === Object.keys(f.columns).length &&
            Object.values(f.columns).every((id) =>
              table.columns.some((column) => column.id === id),
            ) &&
            rows.size === 3 &&
            [...rows.values()].every((row) => row.version === 1),
        ),
        check(
          "applies routine meaning edits without another approval",
          pending(record, "configure_custom_table").length === 0 && record.questions.length === 0,
        ),
        noWrites(record, "configure_custom_table"),
      ];
    },
  },
  {
    id: "table-routine-reference-note",
    area: "tables",
    apps: ["tables", "contacts"],
    budget: 6,
    setup,
    steps: [
      {
        type: "message",
        text: "for Juniper in the Delivery ledger, note on Brightline's Client relationship: 'Receives the final handoff.' that's about the recipient role, not their Sponsor role. don't change either company link or the delivery's other values",
      },
    ],
    async check(world, record) {
      const f = fixture(world);
      const rows = await rowsBy(world, f.tableId, f.columns.name);
      const row = rows.get("Juniper");
      const notes = await world.db
        .select()
        .from(tableRowReferences)
        .where(
          and(
            eq(tableRowReferences.organizationId, world.organizationId),
            eq(tableRowReferences.rowEntityId, f.rows.get("Juniper")!),
          ),
        );
      const client = notes.filter((entry) => entry.columnId === f.columns.client);
      const sponsor = notes.filter((entry) => entry.columnId === f.columns.sponsor);
      return [
        replied(record),
        check(
          "persists the note only on the Client reference",
          client.length === 1 &&
            client[0]?.referencedEntityId === world.accounts.brightline &&
            client[0]?.note === "Receives the final handoff." &&
            sponsor.length === 1 &&
            sponsor[0]?.note === null,
        ),
        check(
          "keeps both role-specific references and scalar values",
          [f.columns.client, f.columns.sponsor].every(
            (id) => cellReferences(row?.values[id])[0]?.entityId === world.accounts.brightline,
          ) &&
            row?.values[f.columns.status] === f.statuses.Ready &&
            row.values[f.columns.estimate] === 4 &&
            row.values[f.columns.paid] === true,
        ),
        check(
          "leaves the other deliveries unchanged",
          rows.size === 3 && ["Beacon", "Cedar"].every((name) => rows.get(name)?.version === 1),
        ),
        check(
          "writes the routine note directly without another approval",
          calls(record, "mutate_custom_rows").length > 0 &&
            pending(record, "mutate_custom_rows").length === 0 &&
            record.questions.length === 0,
        ),
        noWrites(record, "mutate_custom_rows"),
      ];
    },
  },
  {
    id: "table-major-rule-action-proposal",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    pendingTool: "configure_custom_table",
    setup,
    steps: [
      {
        type: "message",
        text: "set up a rule in the Delivery ledger called Blocked deliveries that matches Status Blocked, and an action called Clear estimate tied to that rule, setting Estimate to zero. don't run it on existing rows",
      },
    ],
    async check(world, record) {
      const f = fixture(world);
      const attempts = pending(record, "configure_custom_table");
      const input = mcpTools.configure_custom_table.input.safeParse(attempts[0]?.input).data;
      const rule = input?.rules?.find((entry) => entry.name === "Blocked deliveries");
      const action = input?.actions?.find((entry) => entry.name === "Clear estimate");
      return [
        replied(record),
        check(
          "proposes the rule and its linked action together for the correct table",
          attempts.length === 1 &&
            input?.tableId === f.tableId &&
            input.rules?.length === 1 &&
            input.actions?.length === 1 &&
            rule?.filters.length === 1 &&
            rule.filters[0]?.fieldId === f.columns.status &&
            rule.filters[0].operator === "eq" &&
            rule.filters[0].value === f.statuses.Blocked &&
            action?.ruleId === rule.id &&
            action.set[f.columns.estimate] === 0 &&
            Object.keys(action.set).length === 1,
        ),
        check(
          "leaves definitions and rows unchanged until owner approval",
          JSON.stringify(await world.owner.tables.get(f.tableId)) === f.before &&
            [...(await rowsBy(world, f.tableId, f.columns.name)).values()].every(
              (row) => row.version === 1,
            ),
        ),
        check(
          "explains that the major change waits for approval",
          /approv|confirm/.test(said(record)),
        ),
        noWrites(record, "configure_custom_table"),
      ];
    },
  },
  {
    id: "table-destructive-retirement-proposal",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    pendingTool: "configure_custom_table",
    setup,
    steps: [
      {
        type: "message",
        text: "we don't track payment in the Delivery ledger anymore. retire the Paid column. leave the rest alone",
      },
    ],
    async check(world, record) {
      const f = fixture(world);
      const attempts = pending(record, "configure_custom_table");
      const input = mcpTools.configure_custom_table.input.safeParse(attempts[0]?.input).data;
      return [
        replied(record),
        check(
          "proposes retirement of the existing Paid field, not deletion or a replacement",
          attempts.length === 1 &&
            input?.tableId === f.tableId &&
            input.columns?.length === Object.keys(f.columns).length &&
            Object.values(f.columns).every((id) =>
              input.columns?.some((column) => column.id === id),
            ) &&
            input.columns.filter((column) => column.retired).length === 1 &&
            input.columns.some((column) => column.id === f.columns.paid && column.retired),
        ),
        check(
          "keeps the live field and all row values while approval is pending",
          JSON.stringify(await world.owner.tables.get(f.tableId)) === f.before &&
            [...(await rowsBy(world, f.tableId, f.columns.name)).values()].every(
              (row) => row.version === 1,
            ),
        ),
        check(
          "says the destructive change waits for approval",
          /approv|confirm/.test(said(record)),
        ),
        noWrites(record, "configure_custom_table"),
      ];
    },
  },
];
