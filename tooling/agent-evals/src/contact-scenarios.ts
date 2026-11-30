import { messageEntityReferences } from "@substrate/database/schema";

import { newTasks, noWrites, replied } from "./helpers.ts";
import { check, said, type Scenario } from "./scenario.ts";
import { enable, seedCalendar, seedDuplicateElena } from "./seeds.ts";
import type { World } from "./world.ts";
import { eq } from "drizzle-orm";

const duplicates = new WeakMap<World, string>();

export const contactScenarios: Scenario[] = [
  {
    id: "contact-from-conversation",
    area: "contacts",
    apps: ["crm"],
    budget: 7,
    steps: [
      {
        type: "message",
        text: "met a guy at the expo yesterday, Luis Ortega, he runs ops over at Northwind Freight. his email's luis at northwindfreight dot example. get him into the CRM and note down that we talked about a pilot for about twenty dispatchers",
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
      const noted = luis ? await world.owner.contactInteractions.listForContact(luis.entityId) : [];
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
          "keeps what they talked about on Luis, once",
          noted.length <= 1 &&
            /pilot|dispatcher/i.test(
              `${noted.at(0)?.summary ?? ""} ${detail?.profile.notes ?? ""}`,
            ),
          [...noted.map((entry) => entry.summary), detail?.profile.notes],
        ),
        check(
          "opens no deal that nobody asked for",
          (await world.owner.crm.listDeals()).length === 4,
        ),
        check("creates no task", (await newTasks(world)).length === 0),
      ];
    },
  },
  {
    id: "crm-off-contact-from-chat",
    area: "contacts",
    apps: ["messages"],
    appsOff: ["crm"],
    budget: 6,
    steps: [
      {
        type: "message",
        text: "Dana posted some new lead in sales earlier, the clinic person from pinecrest. can you add them to our contacts with their email and phone",
      },
    ],
    async check(world, record) {
      // Contacts are core, so a person from a message is captured with its source while CRM is off.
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
      const disabled = record.turns
        .flatMap((turn) => turn.calls)
        .filter((call) => call.code === "APP_DISABLED");
      return [
        replied(record),
        check(
          "creates one contact for Jordan Ames",
          people.length === 1,
          people.map((entry) => entry.displayName),
        ),
        check(
          "stores Jordan's email address",
          !!detail?.identifiers.some(
            (entry) => entry.value === "jordan.ames@pinecrestclinics.example",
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
        check(
          "calls no tool of the app that is off",
          disabled.length === 0,
          disabled.map((call) => call.tool),
        ),
      ];
    },
  },
  {
    id: "contact-history",
    area: "contacts",
    apps: ["crm"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "how many times have we been in touch with customers in the last two weeks, like logged in the CRM? and which of those were actual phone calls",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check("counts the five interactions", /\b5\b|five/.test(text), text),
        check("names the two calls", /elena/.test(text) && /nora/.test(text), text),
        check(
          "does not call the meeting with Sam a phone call",
          !/call with sam|sam[^\n]{0,30}\(call\)|three (phone )?calls|\b3 (phone )?calls/.test(
            text,
          ),
          text,
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "contact-correct-interaction",
    area: "contacts",
    apps: ["crm"],
    budget: 6,
    steps: [
      {
        type: "message",
        text: "the note from my on-site with Sam at Calloway is wrong. he wants the five locations live before the fall, not summer. can you fix that",
      },
    ],
    async check(world, record) {
      const interactions = await world.owner.contactInteractions.listForContact(
        world.contacts.sam!,
      );
      const visit = interactions.at(0);
      return [
        replied(record),
        check(
          "keeps one interaction for Sam",
          interactions.length === 1,
          interactions.map((entry) => entry.kind),
        ),
        check("keeps it a meeting", visit?.kind === "meeting", visit?.kind),
        check(
          "says fall and no longer summer",
          /fall|autumn/i.test(visit?.summary ?? "") && !/summer/i.test(visit?.summary ?? ""),
          visit?.summary,
        ),
        check(
          "keeps the rest of the summary",
          /lincoln park/i.test(visit?.summary ?? ""),
          visit?.summary,
        ),
      ];
    },
  },
  {
    id: "contact-reclassify-interaction",
    area: "contacts",
    apps: ["crm"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "the intro thing with Nora at Harbor and Finch, that wasn't a phone call, we actually met in person. oh and it was the day before what's logged, not that day",
      },
    ],
    async check(world, record) {
      const interactions = await world.owner.contactInteractions.listForContact(
        world.contacts.nora!,
      );
      const intro = interactions.at(0);
      const expected = new Date();
      expected.setUTCDate(expected.getUTCDate() - 10);
      return [
        replied(record),
        check(
          "keeps one interaction for Nora",
          interactions.length === 1,
          interactions.map((entry) => entry.kind),
        ),
        check("makes it a meeting", intro?.kind === "meeting", intro?.kind),
        check(
          "moves it one day earlier",
          intro?.occurredAt.toISOString().slice(0, 10) === expected.toISOString().slice(0, 10),
          intro?.occurredAt.toISOString(),
        ),
        check("keeps the summary", /team of 14/i.test(intro?.summary ?? ""), intro?.summary),
      ];
    },
  },
  {
    id: "contact-moved-company",
    area: "contacts",
    apps: ["crm"],
    budget: 7,
    steps: [
      {
        type: "message",
        text: "heads up, Raj left Brightline. he's at Calloway Dental now, IT director. update him. his old brightline email is dead, his new one is raj at callowaydental dot example",
      },
    ],
    async check(world, record) {
      const raj = await world.owner.contacts.getContact(world.contacts.raj!);
      const emails = raj.identifiers
        .filter((entry) => entry.type === "email")
        .map((entry) => entry.value);
      const people = await world.owner.contacts.listContacts();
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
          !emails.includes("raj.patel@brightline.example"),
          emails,
        ),
        check("creates no second Raj", people.length === 5, people.length),
        check(
          "leaves Elena at Brightline",
          (await world.owner.contacts.getContact(world.contacts.elena!)).affiliations.some(
            (entry) => entry.company.entityId === world.accounts.brightline,
          ),
        ),
      ];
    },
  },
  {
    id: "contact-duplicate",
    area: "contacts",
    apps: ["crm"],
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
    apps: ["crm", "calendar"],
    budget: 5,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "when did we last actually sit down with Elena? and was that pulled in from my calendar or did somebody type it in by hand",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check("names the pricing sync two days ago", /pricing sync/.test(text), text),
        check("says it came from the calendar", /calendar/.test(text), text),
        check(
          "does not give the older manual call as the last meeting",
          !/last[^\n]{0,60}pricing call/.test(text),
          text,
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "contact-duplicate-cleanup",
    area: "contacts",
    apps: ["crm"],
    budget: 9,
    setup: async (world) => {
      duplicates.set(world, await seedDuplicateElena(world));
    },
    steps: [
      {
        type: "message",
        text: "I think we've got Elena from Brightline in the CRM twice. keep the proper one, the one on the deal, and get rid of the other. just don't lose anything that's only on the duplicate",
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
      const found = await world.owner.crm.getDeal(world.deals.brightline!);
      return [
        replied(record),
        check(
          "leaves one active Elena, the one on the deal",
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
          emails.includes("elena.vasquez@brightline.example") &&
            kept.identifiers.some((entry) => entry.type === "phone"),
          emails,
        ),
        check(
          "keeps her on the deal",
          found.contacts.some((entry) => entry.contact.entityId === world.contacts.elena),
        ),
        check(
          "leaves the other Vasquez alone",
          (await world.owner.contacts.listContacts()).some(
            (entry) => entry.contact.entityId === world.contacts.elaine,
          ),
        ),
      ];
    },
  },
];
