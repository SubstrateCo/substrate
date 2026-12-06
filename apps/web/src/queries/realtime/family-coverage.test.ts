import { recordHint, type RealtimeEvent } from "@substrate/contracts/realtime";

import { QueryClient, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { queryTargetFilter } from "../targets";
import { realtimeQueryTargets } from "./cache";
import { expect, test } from "bun:test";

type Change = Extract<RealtimeEvent, { type: "change" }>;

const change = (detail: Omit<Change, "version" | "type" | "id" | "organizationId">): Change => ({
  version: 1,
  type: "change",
  id: crypto.randomUUID(),
  organizationId: "org",
  ...detail,
});

/** Which of the seeded keys a change's targets match. */
function matched(event: Change, entries: [QueryKey, unknown][]) {
  const client = new QueryClient();
  for (const [queryKey, data] of entries) client.setQueryData(queryKey, data);
  const hit = new Set(
    realtimeQueryTargets(event, "user").flatMap((target) =>
      client
        .getQueryCache()
        .findAll(queryTargetFilter(target))
        .map((query) => query.queryHash),
    ),
  );
  const keys = entries.flatMap(([queryKey]) =>
    hit.has(client.getQueryCache().find({ queryKey, exact: true })!.queryHash) ? [queryKey] : [],
  );
  client.clear();
  return keys;
}

test("a person's new name or picture refreshes every read that shows it, and no other", () => {
  const showsNames: QueryKey[] = [
    queryKeys.organizationPeople("org"),
    [...queryKeys.tables("org"), "people", "table"],
    [...queryKeys.tables("org"), "rows", { tableId: "table" }],
    [...queryKeys.crm("org"), "management", "people"],
    [...queryKeys.crm("org"), "timeline", "deal", "all", ""],
    [...queryKeys.interfaces("org"), "people", "interface"],
    [...queryKeys.fileLibrary("org"), "access", "file"],
    queryKeys.meeting("org", "conversation"),
  ];
  const showsIds: QueryKey[] = [
    [...queryKeys.tables("org"), "list"],
    [...queryKeys.interfaces("org"), "list"],
    [...queryKeys.interfaces("org"), "interface", "interface"],
    [...queryKeys.crm("org"), "deals", "list"],
    [...queryKeys.fileLibrary("org"), "list"],
  ];
  const entries = [...showsNames, ...showsIds].map((key): [QueryKey, unknown] => [key, {}]);
  expect(matched(change({ domain: "profile" }), entries)).toEqual(showsNames);
});

test("a renamed record refreshes only the table rows whose record cells name it", () => {
  const contact = crypto.randomUUID();
  const row = (id: string, references: string[]) => ({
    entityId: id,
    tableEntityId: "table",
    title: id,
    version: 1,
    values: {
      customer: references.map((entityId) => ({ entityType: "contact", entityId, title: "Old" })),
    },
  });
  const naming: QueryKey = [...queryKeys.tables("org"), "rows", { tableId: "naming" }];
  const other: QueryKey = [...queryKeys.tables("org"), "rows", { tableId: "other" }];
  const openRow: QueryKey = [...queryKeys.tables("org"), "row", "open"];
  const hint = recordHint(
    "org",
    { entityId: contact, entityType: "contact", accessEntityId: contact },
    ["detail"],
  );
  const { audience: _audience, ...detail } = hint;
  const keys = matched(change(detail), [
    [naming, { rows: [row("a", [contact])] }],
    [other, { rows: [row("b", [crypto.randomUUID()])] }],
    [openRow, row("open", [contact])],
  ]);
  expect(keys).toEqual([naming, openRow]);
});

test("an interface hint refreshes the interface list and that interface only", () => {
  const list: QueryKey = [...queryKeys.interfaces("org"), "list"];
  const named: QueryKey = [...queryKeys.interfaces("org"), "interface", "named"];
  const other: QueryKey = [...queryKeys.interfaces("org"), "interface", "other"];
  const keys = matched(change({ domain: "interfaces", entityId: "named" }), [
    [list, []],
    [named, {}],
    [other, {}],
  ]);
  expect(keys).toEqual([list, named]);
});

test("a renamed contact refreshes the calendar events that name it, and a company its owner's deals", () => {
  const contact = crypto.randomUUID();
  const event = (contactEntityId: string) => ({
    interactions: [{ entityId: crypto.randomUUID(), contactEntityId, contactName: "Old" }],
    attendees: [],
  });
  const naming: QueryKey = [...queryKeys.calendar("org"), "event", "naming"];
  const other: QueryKey = [...queryKeys.calendar("org"), "event", "other"];
  const { audience: _audience, ...renamed } = recordHint(
    "org",
    { entityId: contact, entityType: "contact", accessEntityId: contact },
    ["detail"],
  );
  expect(
    matched(change(renamed), [
      [naming, event(contact)],
      [other, event(crypto.randomUUID())],
    ]),
  ).toEqual([naming]);
  // Owned deals show their company's name and sit under the responsible key, which every
  // record detail hint refreshes.
  const company = crypto.randomUUID();
  const deals: QueryKey = [...queryKeys.responsible("org"), "deals"];
  const { audience: _companyAudience, ...companyRenamed } = recordHint(
    "org",
    { entityId: company, entityType: "company", accessEntityId: company },
    ["detail"],
  );
  expect(matched(change(companyRenamed), [[deals, { items: [] }]])).toEqual([deals]);
});

test("a renamed company or contact refreshes the deal, contact and company details that name it", () => {
  const company = crypto.randomUUID();
  const deal: QueryKey = [...queryKeys.crm("org"), "deals", "deal"];
  const otherDeal: QueryKey = [...queryKeys.crm("org"), "deals", "other"];
  const contact: QueryKey = [...queryKeys.contacts("org"), "record", "person"];
  const otherContact: QueryKey = [...queryKeys.contacts("org"), "record", "other"];
  const { audience: _audience, ...renamed } = recordHint(
    "org",
    { entityId: company, entityType: "company", accessEntityId: company },
    ["detail"],
  );
  const keys = matched(change(renamed), [
    [deal, { company: { entityId: company }, contacts: [] }],
    [otherDeal, { company: null, contacts: [] }],
    [contact, { affiliations: [{ company: { entityId: company } }] }],
    [otherContact, { affiliations: [] }],
  ]);
  expect(keys).toEqual([deal, contact]);
});
