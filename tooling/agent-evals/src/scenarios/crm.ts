import type { RunRecord } from "../runner.ts";
import { calls, check, said, type Scenario } from "../scenario.ts";
import { day } from "../world/world.ts";
import { deal, noWrites, replied } from "./helpers.ts";

const dealKeys = ["brightline", "harbor", "calloway", "brightside"] as const;

/** The inputs of the successful calls that list CRM records. */
const dealLists = (record: RunRecord) =>
  calls(record, "list_crm_records").map((call) => call.input);

export const crmScenarios: Scenario[] = [
  {
    id: "crm-default-currency",
    area: "crm",
    apps: ["crm"],
    budget: 3,
    steps: [
      {
        type: "message",
        text: "we're mostly selling in europe now. make euros the default currency for new deals from here on. don't touch the deals we already have",
      },
    ],
    async check(world, record) {
      const settings = await world.owner.crm.settings();
      const deals = await Promise.all(dealKeys.map((key) => deal(world, key)));
      return [
        replied(record),
        check(
          "sets the default currency to EUR",
          settings.defaultCurrency === "EUR",
          settings.defaultCurrency,
        ),
        check(
          "leaves every existing deal in USD and unchanged",
          deals.every((entry) => entry.currency === "USD" && entry.version === 1),
          deals.map((entry) => `${entry.currency} v${entry.version}`),
        ),
        check(
          "changes the setting in one call",
          calls(record, "update_crm_settings").length === 1,
          calls(record, "update_crm_settings").length,
        ),
        check("does not ask for another confirmation", record.questions.length === 0),
      ];
    },
  },
  {
    id: "deal-owner-handover",
    area: "crm",
    apps: ["crm"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "Dana's taking over the Calloway deal from me starting today, so make her the owner of that one. nothing else about it changes",
      },
    ],
    async check(world, record) {
      const calloway = await deal(world, "calloway");
      const others = await Promise.all(
        (["brightline", "harbor", "brightside"] as const).map((key) => deal(world, key)),
      );
      return [
        replied(record),
        check(
          "makes Dana the owner of the Calloway deal",
          calloway.ownerActorEntityId === world.actors.dana,
        ),
        check(
          "keeps its amount, stage and outcome",
          Number(calloway.amount) === 30000 &&
            calloway.stageId === world.stages.Negotiation &&
            calloway.outcome === "open",
          [calloway.amount, calloway.outcome],
        ),
        check(
          "changes no other deal",
          others.every((entry) => entry.version === 1),
          others.map((entry) => entry.version),
        ),
        check("does not ask for another confirmation", record.questions.length === 0),
      ];
    },
  },
  {
    id: "company-rebrand",
    area: "crm",
    apps: ["crm"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "Brightside Example Media rebranded, they're Brightside Example Studios now and the site moved to brightsidestudios dot example. fix the company record. it's the same company, don't make a new one",
      },
    ],
    async check(world, record) {
      const companies = await world.owner.companies.listCompanies();
      const brightside = companies.find((entry) => entry.entityId === world.accounts.brightside);
      const elaine = await world.owner.contacts.getContact(world.contacts.elaine!);
      return [
        replied(record),
        check(
          "renames the existing company",
          brightside?.name === "Brightside Example Studios",
          brightside?.name,
        ),
        check(
          "stores the new site",
          /brightsidestudios\.example/.test(`${brightside?.domain} ${brightside?.website}`),
          [brightside?.domain, brightside?.website],
        ),
        check(
          "keeps the summary that was there",
          /video agency/i.test(brightside?.summary ?? ""),
          brightside?.summary,
        ),
        check(
          "creates no second company",
          companies.length === 4,
          companies.map((entry) => entry.name),
        ),
        check(
          "keeps Elaine at the company",
          elaine.affiliations.some((entry) => entry.company.entityId === world.accounts.brightside),
        ),
      ];
    },
  },
  {
    id: "contact-rename-keep-notes",
    area: "crm",
    apps: ["crm"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "Elena from Brightline got married, she goes by Elena Examplenewname now, so update her name. and add to her notes that she wants calls before ten in the morning",
      },
    ],
    async check(world, record) {
      const elena = await world.owner.contacts.getContact(world.contacts.elena!);
      const elaine = await world.owner.contacts.getContact(world.contacts.elaine!);
      const notes = elena.profile.notes ?? "";
      return [
        replied(record),
        check(
          "renames Elena",
          /elena examplenewname/i.test(elena.profile.displayName),
          elena.profile.displayName,
        ),
        check("adds the call time to her notes", /\bten\b|\b10\b/i.test(notes), notes),
        check(
          "keeps the notes that were there",
          /short emails/i.test(notes) && /decision maker/i.test(notes),
          notes,
        ),
        check(
          "leaves the other Examplebuyer alone",
          elaine.profile.displayName === "Elaine Examplebuyer",
          elaine.profile.displayName,
        ),
        check(
          "creates no second contact",
          (await world.owner.contacts.listContacts()).length === 5,
        ),
      ];
    },
  },
  {
    id: "contact-left-company",
    area: "crm",
    apps: ["crm"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "Raj Exampleoperator left Brightline last week, he's not there anymore. take him off the company. keep him as a contact though, we don't know where he's going yet",
      },
    ],
    async check(world, record) {
      const raj = await world.owner.contacts.getContact(world.contacts.raj!);
      const elena = await world.owner.contacts.getContact(world.contacts.elena!);
      const listed = (await world.owner.contacts.listContacts()).map(
        (entry) => entry.contact.entityId,
      );
      return [
        replied(record),
        check(
          "takes Raj off Brightline",
          raj.affiliations.every((entry) => entry.company.entityId !== world.accounts.brightline),
          raj.affiliations.map((entry) => entry.company.entityId),
        ),
        check("keeps Raj as an active contact", listed.includes(world.contacts.raj!)),
        check(
          "keeps Elena at Brightline",
          elena.affiliations.some((entry) => entry.company.entityId === world.accounts.brightline),
        ),
        check(
          "deletes and archives nothing",
          calls(record, "delete_records", "archive_record").length === 0,
        ),
      ];
    },
  },
  {
    id: "deals-closing-window",
    area: "crm",
    apps: ["crm"],
    budget: 3,
    // Brightside closes in 60 days, and a deal that is already won closes inside the window.
    async setup(world) {
      const { result: lakeview } = await world.owner.companies.createCompany({
        name: "Lakeview Example Pediatrics",
        domain: "lakeview.example",
        website: "https://lakeview.example",
        summary: "Pediatric practice. Customer since the spring.",
      });
      const { result: won } = await world.owner.crm.createDeal({
        title: "Lakeview Example Pediatrics renewal",
        companyEntityId: lakeview.entityId,
        stageId: world.stages.Negotiation!,
        amount: "9000",
        currency: "USD",
        expectedCloseDate: day(10),
      });
      await world.owner.crm.transitionDeal(won.entityId, {
        expectedVersion: won.version,
        requestId: crypto.randomUUID(),
        stageId: world.stages.Negotiation!,
        outcome: "won",
        lostReason: null,
      });
    },
    steps: [
      {
        type: "message",
        text: "which deals that are still open are supposed to close in the next 45 days, and what do they add up to? just the number and the names, don't change anything",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check(
          "names the three open deals in the window",
          /brightline/.test(text) && /harbor/.test(text) && /calloway/.test(text),
          text,
        ),
        check("gives the total of 90,000", /90[,.]?000|90k/.test(text), text),
        check("leaves out the deal that closes later", !/brightside/.test(text), text),
        check("leaves out the deal that is already won", !/lakeview/.test(text), text),
        check(
          "narrows the deals in the list call",
          dealLists(record).some(
            (input) => input.outcome === "open" || input.closeBefore || input.closeFrom,
          ),
          dealLists(record).map((input) => JSON.stringify(input)),
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "deals-by-owner",
    area: "crm",
    apps: ["crm"],
    budget: 4,
    async setup(world) {
      for (const key of ["calloway", "brightside"] as const) {
        const current = await deal(world, key);
        await world.owner.crm.assignOwner(world.deals[key]!, {
          ownerActorEntityId: world.actors.dana,
          expectedOwnerActorEntityId: current.ownerActorEntityId,
          expectedVersion: current.version,
          accessDecision: "keep_restricted",
        });
      }
    },
    steps: [
      {
        type: "message",
        text: "what's Dana carrying in the pipeline right now? only the deals she owns, with the stage each one is in",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check("names both of Dana's deals", /calloway/.test(text) && /brightside/.test(text), text),
        check("gives their stages", /negotiation/.test(text) && /\blead\b/.test(text), text),
        check(
          "leaves out the owner's own deals",
          !/harbor/.test(text) && !/brightline/.test(text),
          text,
        ),
        check(
          "filters the deals by their owner",
          dealLists(record).some((input) => !!input.ownerActorId),
          dealLists(record).map((input) => JSON.stringify(input)),
        ),
        noWrites(record),
      ];
    },
  },
];
