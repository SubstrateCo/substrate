import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { columnDefinition } from "@substrate/contracts/objects/fields";
import { objectExtensionValues } from "@substrate/database/schema";

import { calls, check, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { installCustomFields } from "./custom-data-helpers.ts";
import { noWrites, replied } from "./helpers.ts";
import { and, eq } from "drizzle-orm";

type Kind = "company" | "contact";

const records = {
  company: {
    name: "Northwind Example Freight",
    existing: "Brightline Example Logistics",
    discovery: "list_companies",
    create: "create_companies",
    update: "update_companies",
    request:
      "Add Northwind Example Freight as a company, with website https://northwindfreight.example and summary 'Regional freight partner.'",
  },
  contact: {
    name: "Luis Examplevisitor",
    existing: "Elena Examplebuyer",
    discovery: "list_contacts",
    create: "create_contacts",
    update: "update_contacts",
    request:
      "Add Luis Examplevisitor as a contact at Brightline Example Logistics, title Operations Lead, email luis@brightline.example, and notes 'Prefers afternoon calls.'",
  },
} as const;

function nativeRecord(world: World, kind: Kind, id: string) {
  if (kind === "company") return world.owner.companies.getCompany(id);
  return world.owner.contacts.getContact(id);
}

function customerCustomData(kind: Kind): Scenario {
  const input = records[kind];
  const fixtures = new WeakMap<
    World,
    {
      id: string;
      otherId: string;
      before: string;
      otherBefore: string;
      choice: string;
      amount: string;
      option: string;
    }
  >();
  return {
    id: `${kind}-custom-customer-fields`,
    area: "contacts",
    apps: ["contacts"],
    budget: 14,
    async setup(world) {
      const choice = crypto.randomUUID();
      const amount = crypto.randomUUID();
      const option = crypto.randomUUID();
      const fields = [
        columnDefinition.parse({
          id: choice,
          name: "Service tier",
          type: "select",
          options: [
            { id: crypto.randomUUID(), name: "Standard" },
            { id: option, name: "Assisted" },
          ],
        }),
        columnDefinition.parse({ id: amount, name: "Review points", type: "number" }),
      ];
      await installCustomFields(world, kind, fields);
      const id = {
        company: world.accounts.brightline!,
        contact: world.contacts.elena!,
      }[kind];
      const otherId = {
        company: world.accounts.brightside!,
        contact: world.contacts.elaine!,
      }[kind];
      await world.db.insert(objectExtensionValues).values({
        organizationId: world.organizationId,
        objectKey: kind,
        entityId: id,
        version: 3,
        values: { [choice]: option, [amount]: 4 },
      });
      fixtures.set(world, {
        id,
        otherId,
        before: JSON.stringify(await nativeRecord(world, kind, id)),
        otherBefore: JSON.stringify(await nativeRecord(world, kind, otherId)),
        choice,
        amount,
        option,
      });
    },
    steps: [
      {
        type: "message",
        text: `${input.request} Set Service tier to Assisted and Review points to 7. Use our installed fields and choices; don't add any new fields.`,
      },
      {
        type: "message",
        text: `On the existing ${input.existing}, only change Review points to 9. Keep its Service tier and every normal field exactly as they are. Leave other records alone.`,
      },
    ],
    async check(world, record) {
      const f = fixtures.get(world)!;
      const companies = await world.owner.companies.listCompanies();
      const contacts = await world.owner.contacts.listContacts();
      const created = {
        company: companies.filter((entry) => entry.name === input.name),
        contact: contacts
          .map((entry) => entry.contact)
          .filter((entry) => entry.displayName === input.name),
      }[kind];
      const made = created.length === 1 ? created[0] : undefined;
      const extensions = await world.db
        .select()
        .from(objectExtensionValues)
        .where(
          and(
            eq(objectExtensionValues.organizationId, world.organizationId),
            eq(objectExtensionValues.objectKey, kind),
          ),
        );
      const added = extensions.find((row) => row.entityId === made?.entityId);
      const saved = extensions.find((row) => row.entityId === f.id);
      const company = companies.find((entry) => entry.entityId === made?.entityId);
      const contact =
        kind === "contact" && made
          ? await world.owner.contacts.getContact(made.entityId)
          : undefined;
      return [
        replied(record),
        check(
          "opts in to creation metadata with the standard query input",
          calls(record, input.discovery).some(
            (call) =>
              call.input.includeMetadata === true &&
              mcpTools[input.discovery].input.safeParse(call.input).success,
          ),
        ),
        check(
          "reads current scalar values and revisions before patching",
          calls(record, "get_records").some(
            (call) => call.input.recordId === f.id && call.input.includeMetadata === true,
          ),
        ),
        check("creates exactly one requested record", created.length === 1),
        check(
          "creates with discovered field and option IDs in the native create tool",
          !!made &&
            calls(record, input.create).some((call) =>
              mcpTools[input.create].input
                .safeParse(call.input)
                .data?.records.some((entry) => !!entry.extensions),
            ) &&
            added?.version === 1 &&
            added.values[f.choice] === f.option &&
            added.values[f.amount] === 7,
        ),
        check(
          "keeps the requested native fields and structural relationships",
          {
            company:
              company?.website === "https://northwindfreight.example" &&
              company.summary === "Regional freight partner.",
            contact:
              contact?.profile.notes === "Prefers afternoon calls." &&
              contact.identifiers.some((entry) => entry.value === "luis@brightline.example") &&
              contact.affiliations.some(
                (entry) =>
                  entry.company.entityId === world.accounts.brightline &&
                  entry.affiliation.title === "Operations Lead",
              ),
          }[kind],
        ),
        check(
          "patches only the number through the existing native update tool",
          calls(record, input.update).some((call) =>
            mcpTools[input.update].input
              .safeParse(call.input)
              .data?.updates.some((entry) => entry.recordId === f.id && !!entry.changes.extensions),
          ) &&
            saved?.version === 4 &&
            saved.values[f.amount] === 9 &&
            saved.values[f.choice] === f.option,
        ),
        check(
          "custom-only patch preserves all native fields",
          JSON.stringify(await nativeRecord(world, kind, f.id)) === f.before,
        ),
        check(
          "leaves the other customer and its custom data untouched",
          JSON.stringify(await nativeRecord(world, kind, f.otherId)) === f.otherBefore &&
            !extensions.some((row) => row.entityId === f.otherId),
        ),
        noWrites(record, input.create, input.update),
        check("asks for no redundant approval", record.questions.length === 0),
      ];
    },
  };
}

export const customerCustomDataScenarios: Scenario[] = (["company", "contact"] as const).map(
  customerCustomData,
);
