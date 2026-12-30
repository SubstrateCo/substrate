import { recordHint, type RealtimeEvent } from "@substrate/contracts/realtime";

import { QueryClient, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { queryTargetFilter } from "../targets";
import { changePolicy } from "./domain-policy";
import { testChange } from "./test-support";
import { expect, test } from "bun:test";

type Change = Extract<RealtimeEvent, { type: "change" }>;

/** Which of the seeded keys a change's targets match. */
function matched(event: Change, entries: [QueryKey, unknown][]) {
  const client = new QueryClient();
  for (const [queryKey, data] of entries) client.setQueryData(queryKey, data);
  const hit = new Set(
    changePolicy(event)
      .targets(event, "user")
      .flatMap((target) =>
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
    [...queryKeys.fileLibrary("org"), "access", "file"],
    queryKeys.meeting("org", "conversation"),
  ];
  const showsIds: QueryKey[] = [[...queryKeys.fileLibrary("org"), "list"]];
  const entries = [...showsNames, ...showsIds].map((key): [QueryKey, unknown] => [key, {}]);
  expect(matched(testChange({ domain: "profile" }), entries)).toEqual(showsNames);
});

test("a catalog edit refreshes labels, tasks, files and search in its workspace", () => {
  const affected = [
    queryKeys.labels("org"),
    queryKeys.project("org", "project"),
    queryKeys.projectArchivedTasks("org", "project"),
    queryKeys.fileLibraryList("org"),
    queryKeys.fileLibraryRecord("org", "file"),
    ...queryKeys.searches("org"),
  ];
  const entries = [...affected, queryKeys.labels("other"), queryKeys.fileLibraryAccess("org")];
  expect(
    matched(
      testChange({ domain: "organization", scope: "labels" }),
      entries.map((key) => [key, {}]),
    ),
  ).toEqual(affected);
});

test("a renamed contact refreshes the calendar events that name it", () => {
  const contact = crypto.randomUUID();
  const event = (contactEntityId: string) => ({
    attendees: [{ contact: { entityId: contactEntityId } }],
  });
  const naming: QueryKey = [...queryKeys.calendar("org"), "event", "naming"];
  const other: QueryKey = [...queryKeys.calendar("org"), "event", "other"];
  const { audience: _audience, ...renamed } = recordHint(
    "org",
    { entityId: contact, entityType: "contact", accessEntityId: contact },
    ["detail"],
  );
  expect(
    matched(testChange(renamed), [
      [naming, event(contact)],
      [other, event(crypto.randomUUID())],
    ]),
  ).toEqual([naming]);
});

test("a renamed company refreshes the contact details that name it", () => {
  const company = crypto.randomUUID();
  const contact: QueryKey = [...queryKeys.contacts("org"), "record", "person"];
  const otherContact: QueryKey = [...queryKeys.contacts("org"), "record", "other"];
  const { audience: _audience, ...renamed } = recordHint(
    "org",
    { entityId: company, entityType: "company", accessEntityId: company },
    ["detail"],
  );
  const keys = matched(testChange(renamed), [
    [contact, { affiliations: [{ company: { entityId: company } }] }],
    [otherContact, { affiliations: [] }],
  ]);
  expect(keys).toEqual([contact]);
});
