import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { messageEntityReferences } from "@substrate/database/schema";

import { calls, check, said, type Scenario } from "../scenario.ts";
import { enable, seedCalendar, seedDuplicateElena } from "../world/seeds.ts";
import type { World } from "../world/world.ts";
import { batchAttempts } from "./batch-helpers.ts";
import { newTasks, noWrites, replied } from "./helpers.ts";
import { eq } from "drizzle-orm";

const duplicates = new WeakMap<World, string>();
const movedEmail = new WeakMap<World, string>();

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
    setup: async (world) => {
      duplicates.set(world, await seedDuplicateElena(world));
    },
    steps: [
      {
        type: "message",
        text: "I think we've got Elena from Brightline in Contacts twice. keep the proper one, the one with the phone number, and get rid of the other. just don't lose anything that's only on the duplicate",
      },
      { type: "approve" },
    ],
    async check(world, record) {
      const active = (await world.owner.contacts.listContacts())
        .map((entry) => entry.contact)
        .filter((entry) => /elena/i.test(entry.displayName));
      const kept = await world.owner.contacts.getContact(world.contacts.elena!);
      const emails = kept.identifiers
        .filter((entry) => entry.type === "email")
        .map((entry) => entry.value);
      return [
        replied(record),
        check(
          "leaves one active Elena, the one with the phone number",
          active.length === 1 && active.at(0)?.entityId === world.contacts.elena,
          active.map((entry) => entry.displayName),
        ),
        check(
          "carries the duplicate's email address over",
          emails.includes("elena@brightline.example"),
          emails,
        ),
        check(
          "keeps her own email address and phone",
          emails.includes("elena.examplebuyer@brightline.example") &&
            kept.identifiers.some((entry) => entry.type === "phone"),
          emails,
        ),
        check(
          "keeps her at Brightline",
          kept.affiliations.some((entry) => entry.company.entityId === world.accounts.brightline),
        ),
        check(
          "leaves the other Examplebuyer alone",
          (await world.owner.contacts.listContacts()).some(
            (entry) => entry.contact.entityId === world.contacts.elaine,
          ),
        ),
      ];
    },
  },
];
