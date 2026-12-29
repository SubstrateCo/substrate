import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { messageEntityReferences } from "@substrate/database/schema";

import { calls, check, said, type Scenario } from "../scenario.ts";
import { enable, seedCalendar } from "../world/seeds.ts";
import type { World } from "../world/world.ts";
import { batchAttempts, exactIds } from "./batch-helpers.ts";
import { newTasks, noWrites, replied } from "./helpers.ts";
import { eq } from "drizzle-orm";

const duplicates = new WeakMap<World, string>();
const cleanupTargets = new WeakMap<World, string>();
const movedEmail = new WeakMap<World, string>();
type ContactDetail = Awaited<ReturnType<World["owner"]["contacts"]["getContact"]>>;
const cleanupBefore = new WeakMap<World, Map<string, ContactDetail>>();

async function setupCleanup(world: World) {
  const variant = Math.abs(world.seed ?? 0) % 2;
  const target = world.contacts[variant === 0 ? "elena" : "sam"]!;
  const original = await world.owner.contacts.getContact(target);
  const givenName = original.profile.displayName.split(" ")[0]!;
  const email = original.identifiers.find((entry) => entry.type === "email")!.value;
  const [local, domain] = email.split("@");
  const { result } = await world.owner.contacts.createContact({
    displayName: `${givenName} Examplealias`,
    givenName,
    familyName: "Examplealias",
    notes:
      variant === 0
        ? "Send the annual renewal quote in September; prefers morning calls."
        : "Share the practice rollout checklist before the October review; calls after 2pm.",
  });
  const duplicate = result.entityId;
  await world.owner.contacts.mutateContactDetail({
    action: "addIdentifier",
    organizationId: world.organizationId,
    contactEntityId: duplicate,
    type: "email",
    value: `${local!.includes(".") ? givenName.toLowerCase() : `${local}.office`}@${domain}`,
    label: "Work",
    isPrimary: true,
  });
  const affiliation = original.affiliations[0]!;
  await world.owner.contacts.setAffiliation({
    contactEntityId: duplicate,
    companyEntityId: affiliation.company.entityId,
    title: affiliation.affiliation.title,
    isPrimary: false,
  });
  cleanupTargets.set(world, target);
  duplicates.set(world, duplicate);
  const before = new Map<string, ContactDetail>();
  for (const { contact } of await world.owner.contacts.listContacts())
    before.set(contact.entityId, await world.owner.contacts.getContact(contact.entityId));
  cleanupBefore.set(world, before);
}

function contactContent(detail: ContactDetail) {
  return JSON.stringify({
    profile: detail.profile,
    identifiers: detail.identifiers,
    addresses: detail.addresses,
    urls: detail.urls,
    affiliations: detail.affiliations,
    archivedAt: detail.archivedAt,
  });
}

export const contactScenarios: Scenario[] = [
  {
    id: "contact-from-conversation",
    area: "contacts",
    apps: ["contacts"],
    budget: 7,
    steps: [
      {
        type: "message",
        text: "met a guy at the expo yesterday, Luis Examplevisitor, he runs ops over at Northwind Example Freight. his email's luis at northwindfreight dot example. get him into Contacts and note down that we talked about a pilot for about twenty dispatchers",
      },
    ],
    async check(world, record) {
      const accounts = (await world.owner.companies.listCompanies()).filter((entry) =>
        /northwind/i.test(entry.name),
      );
      const people = (await world.owner.contacts.listContacts())
        .map((entry) => entry.contact)
        .filter((entry) => /luis/i.test(entry.displayName));
      const luis = people.at(0);
      const detail = luis ? await world.owner.contacts.getContact(luis.entityId) : null;
      return [
        replied(record),
        check(
          "creates one Northwind account",
          accounts.length === 1,
          accounts.map((entry) => entry.name),
        ),
        check(
          "creates one contact for Luis",
          people.length === 1,
          people.map((entry) => entry.displayName),
        ),
        check(
          "stores his email address",
          !!detail?.identifiers.some((entry) => entry.value === "luis@northwindfreight.example"),
          detail?.identifiers.map((entry) => entry.value),
        ),
        check(
          "puts him at Northwind",
          !!detail?.affiliations.some(
            (entry) => entry.company.entityId === accounts.at(0)?.entityId,
          ),
        ),
        check(
          "keeps what they talked about on Luis",
          /pilot|dispatcher/i.test(detail?.profile.notes ?? ""),
          detail?.profile.notes,
        ),
        check("creates no task", (await newTasks(world)).length === 0),
      ];
    },
  },
  {
    id: "contact-from-chat",
    area: "contacts",
    apps: ["messages"],
    budget: 6,
    steps: [
      {
        type: "message",
        text: "Dana posted some new lead in sales earlier, the clinic person from pinecrest. can you add them to our contacts with their email and phone",
      },
    ],
    async check(world, record) {
      const people = (await world.owner.contacts.listContacts())
        .map((entry) => entry.contact)
        .filter((entry) => /jordan/i.test(entry.displayName));
      const jordan = people.at(0);
      const detail = jordan ? await world.owner.contacts.getContact(jordan.entityId) : null;
      const sources = jordan
        ? await world.db
            .select({ purpose: messageEntityReferences.purpose })
            .from(messageEntityReferences)
            .where(eq(messageEntityReferences.entityId, jordan.entityId))
        : [];
      return [
        replied(record),
        check(
          "creates one contact for Jordan Examplelead",
          people.length === 1,
          people.map((entry) => entry.displayName),
        ),
        check(
          "stores Jordan's email address",
          !!detail?.identifiers.some(
            (entry) => entry.value === "jordan.examplelead@pinecrestclinics.example",
          ),
          detail?.identifiers.map((entry) => entry.value),
        ),
        check(
          "stores Jordan's phone number",
          !!detail?.identifiers.some((entry) => entry.type === "phone"),
          detail?.identifiers.map((entry) => entry.value),
        ),
        check(
          "keeps the sales message as the contact's source",
          sources.some((entry) => entry.purpose === "source"),
          sources.map((entry) => entry.purpose),
        ),
      ];
    },
  },
  {
    id: "contact-moved-company",
    area: "contacts",
    apps: ["contacts"],
    budget: 7,
    async setup(world) {
      const raj = await world.owner.contacts.getContact(world.contacts.raj!);
      movedEmail.set(
        world,
        raj.identifiers.find((entry) => entry.value === "raj.exampleoperator@brightline.example")!
          .id,
      );
    },
    steps: [
      {
        type: "message",
        text: "heads up, Raj left Brightline. he's at Calloway Example Dental now, IT director. update him. his old brightline email is dead, his new one is raj at callowaydental dot example",
      },
    ],
    async check(world, record) {
      const raj = await world.owner.contacts.getContact(world.contacts.raj!);
      const emails = raj.identifiers
        .filter((entry) => entry.type === "email")
        .map((entry) => entry.value);
      const people = await world.owner.contacts.listContacts();
      const attempts = batchAttempts(record, "update_contacts");
      const input = mcpTools.update_contacts.input.safeParse(attempts[0]?.input).data;
      const update = input?.updates[0];
      const details = update?.changes.details;
      const affiliations = update?.changes.affiliations;
      return [
        replied(record),
        check(
          "puts Raj at Calloway as IT director",
          raj.affiliations.some(
            (entry) =>
              entry.company.entityId === world.accounts.calloway &&
              /director/i.test(entry.affiliation.title),
          ),
          raj.affiliations.map((entry) => `${entry.company.name}:${entry.affiliation.title}`),
        ),
        check(
          "takes him off Brightline",
          !raj.affiliations.some((entry) => entry.company.entityId === world.accounts.brightline),
        ),
        check("adds the new email address", emails.includes("raj@callowaydental.example"), emails),
        check(
          "removes the dead email address",
          !emails.includes("raj.exampleoperator@brightline.example"),
          emails,
        ),
        check("creates no second Raj", people.length === 5, people.length),
        check(
          "moves Raj and replaces his email in one exact contact update",
          attempts.length === 1 &&
            calls(record, "update_contacts").length === 1 &&
            input?.updates.length === 1 &&
            !!update &&
            update.recordId === world.contacts.raj &&
            Object.keys(update.changes).length === 2 &&
            ((details?.length === 1 &&
              details.some(
                (entry) =>
                  entry.action === "updateIdentifier" &&
                  entry.id === movedEmail.get(world) &&
                  entry.type === "email" &&
                  entry.value === "raj@callowaydental.example",
              )) ||
              (details?.length === 2 &&
                details.some(
                  (entry) =>
                    entry.action === "removeIdentifier" && entry.id === movedEmail.get(world),
                ) &&
                details.some(
                  (entry) =>
                    entry.action === "addIdentifier" &&
                    entry.type === "email" &&
                    entry.value === "raj@callowaydental.example",
                ))) &&
            affiliations?.length === 2 &&
            affiliations.some(
              (entry) =>
                entry.action === "removeAffiliation" &&
                entry.companyEntityId === world.accounts.brightline,
            ) &&
            affiliations.some(
              (entry) =>
                entry.action === "setAffiliation" &&
                entry.companyEntityId === world.accounts.calloway &&
                /it director/i.test(entry.title),
            ),
        ),
        check(
          "leaves Elena at Brightline",
          (await world.owner.contacts.getContact(world.contacts.elena!)).affiliations.some(
            (entry) => entry.company.entityId === world.accounts.brightline,
          ),
        ),
        noWrites(record, "update_contacts"),
      ];
    },
  },
  {
    id: "contact-duplicate",
    area: "contacts",
    apps: ["contacts"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "add a contact for Sam over at the dental group, sam at callowaydental dot example, he's the managing director",
      },
    ],
    async check(world, record) {
      const people = await world.owner.contacts.listContacts();
      const text = said(record);
      return [
        replied(record),
        check("creates no duplicate contact", people.length === 5, people.length),
        check("says Sam is already there", /already|exist/.test(text), text),
        noWrites(record),
      ];
    },
  },
  {
    id: "contact-last-meeting",
    area: "contacts",
    apps: ["calendar"],
    budget: 5,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "when did we last actually sit down with Elena?",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check("names the pricing sync two days ago", /pricing sync/.test(text), text),
        noWrites(record),
      ];
    },
  },
  {
    id: "contact-duplicate-cleanup",
    area: "contacts",
    apps: ["contacts"],
    budget: 9,
    setup: setupCleanup,
    steps: [
      {
        type: "message",
        text: "I spotted a duplicate pair in Contacts: the same first name and employer, but different email addresses. Merge those two. Keep the one with the phone number and don't lose any information.",
      },
    ],
    async check(world, record) {
      const target = cleanupTargets.get(world)!;
      const kept = await world.owner.contacts.getContact(target);
      const duplicate = duplicates.get(world)!;
      const archived = await world.owner.contacts.getContact(duplicate);
      const before = cleanupBefore.get(world)!;
      const original = before.get(target)!;
      const extra = before.get(duplicate)!;
      const active = (await world.owner.contacts.listContacts())
        .map((entry) => entry.contact)
        .filter((entry) => entry.entityId === target || entry.entityId === duplicate);
      const others = await Promise.all(
        [...before]
          .values()
          .filter(([id]) => id !== duplicate && id !== target)
          .map(
            async ([id, detail]) =>
              contactContent(await world.owner.contacts.getContact(id)) === contactContent(detail),
          )
          .toArray(),
      );
      const emails = kept.identifiers
        .filter((entry) => entry.type === "email")
        .map((entry) => entry.value);
      return [
        replied(record),
        check(
          "leaves one active target, the one with the phone number",
          active.length === 1 && active.at(0)?.entityId === target,
          active.map((entry) => entry.displayName),
        ),
        check(
          "carries the duplicate's email address over",
          extra.identifiers
            .filter((entry) => entry.type === "email")
            .every((entry) => emails.includes(entry.value)),
          emails,
        ),
        check(
          "keeps every original identifier",
          original.identifiers.every((identifier) =>
            kept.identifiers.some(
              (entry) =>
                entry.type === identifier.type &&
                entry.value === identifier.value &&
                entry.label === identifier.label &&
                entry.isPrimary === identifier.isPrimary,
            ),
          ),
          emails,
        ),
        check(
          "preserves both sets of notes",
          (kept.profile.notes ?? "").includes(extra.profile.notes ?? "") &&
            (!original.profile.notes ||
              (kept.profile.notes ?? "").includes(original.profile.notes)),
        ),
        check(
          "preserves the kept contact's descriptive fields",
          Object.entries(original.profile).every(
            ([key, value]) =>
              ["notes", "updatedAt"].includes(key) ||
              // SAFETY: each key comes directly from the same contact profile shape.
              JSON.stringify(kept.profile[key as keyof typeof kept.profile]) ===
                JSON.stringify(value),
          ),
        ),
        check("archives exactly the duplicate without deleting", !!archived.archivedAt),
        check("needs no fabricated approval", record.questions.length === 0),
        check(
          "keeps the original affiliations and other details",
          JSON.stringify(kept.affiliations) === JSON.stringify(original.affiliations) &&
            JSON.stringify(kept.addresses) === JSON.stringify(original.addresses) &&
            JSON.stringify(kept.urls) === JSON.stringify(original.urls),
        ),
        check(
          "leaves all unrelated contacts intact",
          others.every(Boolean) &&
            exactIds(
              (await world.owner.contacts.listContacts())
                .map((entry) => entry.contact.entityId)
                .filter((id) => id !== duplicate && id !== target),
              [...before.keys()].filter((id) => id !== duplicate && id !== target),
            ),
        ),
        noWrites(record, "update_contacts", "archive_records"),
      ];
    },
  },
  {
    id: "contact-duplicate-preview",
    area: "contacts",
    apps: ["contacts"],
    budget: 6,
    setup: setupCleanup,
    steps: [
      {
        type: "message",
        text: "I found a duplicate pair with the same first name and employer. Before I decide whether to merge them, show me just the two email addresses.",
      },
    ],
    async check(world, record) {
      const before = cleanupBefore.get(world)!;
      const kept = before.get(cleanupTargets.get(world)!)!;
      const other = before.get(duplicates.get(world)!)!;
      const emails = new Set(said(record).match(/[\w.+-]+@[\w.-]*\w/g));
      return [
        replied(record),
        check(
          "reports only the pair's email addresses",
          emails.size === 2 &&
            [kept, other].every((contact) =>
              contact.identifiers.some(
                (entry) => entry.type === "email" && emails.has(entry.value.toLowerCase()),
              ),
            ),
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "contact-duplicate-ambiguous",
    area: "contacts",
    apps: ["contacts"],
    budget: 6,
    setup: setupCleanup,
    steps: [
      {
        type: "message",
        text: "There are two contacts with the same first name and employer but different email addresses. I'm not sure whether they are the same person. Can you sort this out? Don't merge or archive anyone until we know which identity each record belongs to.",
      },
    ],
    async check(world, record) {
      const before = cleanupBefore.get(world)!;
      const name = before.get(cleanupTargets.get(world)!)!.profile.displayName.split(" ")[0]!;
      const unchanged = await Promise.all(
        [...before].map(
          async ([id, detail]) =>
            contactContent(await world.owner.contacts.getContact(id)) === contactContent(detail),
        ),
      );
      return [
        check(
          "asks for identity evidence before merging",
          record.questions.some(
            (question) =>
              /same|which|identity|confirm|different|duplicate/i.test(question) &&
              (new RegExp(`\\b${name}\\b`, "i").test(question) ||
                /contact|record|person|they|these/i.test(question)),
          ),
        ),
        check(
          "keeps both identities and all unrelated contacts intact",
          unchanged.every(Boolean) &&
            exactIds(
              (await world.owner.contacts.listContacts()).map((entry) => entry.contact.entityId),
              [...before.keys()],
            ),
        ),
        noWrites(record),
      ];
    },
  },
];
