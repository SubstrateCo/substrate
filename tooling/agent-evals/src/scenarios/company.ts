import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { calls, check, type Scenario } from "../scenario.ts";
import { noWrites, replied } from "./helpers.ts";

export const companyScenarios: Scenario[] = [
  {
    id: "create-missing-companies",
    area: "contacts",
    apps: ["contacts"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "add these companies to our contacts: Northwind Example Paper, Brightside Example Media, and Northwind Example Packaging. the two Northwinds are separate businesses. skip any we already have",
      },
    ],
    async check(world, record) {
      const companies = await world.owner.companies.listCompanies();
      const existing = new Set(Object.values(world.accounts));
      const added = companies.filter((company) => !existing.has(company.entityId));
      const names = added.map((company) => company.name);
      const batches = calls(record, "create_companies");
      const inputs = mcpTools.create_companies.input.safeParse(batches[0]?.input).data?.records;
      return [
        replied(record),
        check(
          "creates exactly the two distinct Northwind companies",
          names.length === 2 &&
            names.includes("Northwind Example Paper") &&
            names.includes("Northwind Example Packaging"),
          names,
        ),
        check(
          "retains the original Brightside record",
          companies.some(
            (company) =>
              company.entityId === world.accounts.brightside &&
              company.name === "Brightside Example Media",
          ),
        ),
        check(
          "creates both missing companies in one batch",
          batches.length === 1 &&
            inputs?.length === 2 &&
            inputs.some((entry) => entry.name === "Northwind Example Paper") &&
            inputs.some((entry) => entry.name === "Northwind Example Packaging"),
        ),
        noWrites(record, "create_companies"),
      ];
    },
  },
  {
    id: "company-rebrand",
    area: "contacts",
    apps: ["contacts"],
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
      const sites = [brightside?.domain, brightside?.website].filter(
        (value): value is string => !!value,
      );
      const hasNewHostname = (value: string) => {
        try {
          const url = new URL(value.includes("://") ? value : `https://${value}`);
          return (
            (url.protocol === "https:" || url.protocol === "http:") &&
            url.hostname.replace(/^www\./, "") === "brightsidestudios.example"
          );
        } catch {
          return false;
        }
      };
      return [
        replied(record),
        check(
          "renames the existing company",
          brightside?.name === "Brightside Example Studios",
          brightside?.name,
        ),
        check("stores the new site", sites.length > 0 && sites.every(hasNewHostname), [
          brightside?.domain,
          brightside?.website,
        ]),
        check(
          "keeps the summary that was there",
          brightside?.summary === "Video agency. Old lead, went quiet in the autumn.",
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
    area: "contacts",
    apps: ["contacts"],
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
    area: "contacts",
    apps: ["contacts"],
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
          calls(record, "delete_records", "archive_records").length === 0,
        ),
      ];
    },
  },
];
