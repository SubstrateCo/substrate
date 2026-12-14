import { hashKey, QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { collectionOptions } from "./collection";
import { recordAspectKey, recordListKey } from "./keys";
import { refreshAfterRecordWrite } from "./mutations";
import { expect, test } from "bun:test";

async function readsAfter(write: Parameters<typeof refreshAfterRecordWrite>[3], keys: QueryKey[]) {
  const client = new QueryClient();
  const reads = keys.map(() => 0);
  const hashes = keys.map((queryKey) => hashKey(queryKey));
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "fetch") return;
    const index = hashes.indexOf(event.query.queryHash);
    if (index >= 0) reads[index]!++;
  });
  const data = () =>
    Object.assign([], { contacts: [], affiliations: [], deals: [], company: null });
  const stops = keys.map((queryKey) =>
    new QueryObserver(client, {
      queryKey,
      initialData: data(),
      staleTime: Infinity,
      queryFn: async () => data(),
    }).subscribe(() => {}),
  );
  try {
    await refreshAfterRecordWrite(
      client,
      "org",
      write.action === "createCompany" ? "companies" : "contacts",
      write,
    );
    return reads;
  } finally {
    stops.forEach((stop) => stop());
    unsubscribe();
    client.clear();
  }
}

const unrelated = [
  [...queryKeys.contacts("org"), "record", "someone"],
  queryKeys.contactInteractions("org"),
  recordListKey("org", "deal"),
  queryKeys.tasks("org"),
  queryKeys.calendar("org"),
  queryKeys.messagePages("org"),
];

test("a new contact refreshes the contact lists, not the rest of the workspace", async () => {
  const reads = await readsAfter(
    { action: "createContact", organizationId: "org", displayName: "Ada" },
    [collectionOptions("org", "contacts").queryKey, ...unrelated],
  );
  expect(reads).toEqual([1, ...unrelated.map(() => 0)]);
});

test("a new company refreshes the company lists, not the rest of the workspace", async () => {
  const reads = await readsAfter(
    {
      action: "createCompany",
      organizationId: "org",
      name: "Acme",
      website: null,
      domain: null,
      summary: "",
    },
    [
      collectionOptions("org", "companies").queryKey,
      collectionOptions("org", "contacts").queryKey,
      ...unrelated,
    ],
  );
  expect(reads).toEqual([1, 0, ...unrelated.map(() => 0)]);
});

test("a contact profile edit refreshes its detail and history, not its related records, discussion or files", async () => {
  const id = "contact";
  const changed = [
    recordAspectKey("org", "contact", id, "detail"),
    recordAspectKey("org", "contact", id, "activity"),
  ];
  const unchanged = [
    [...recordAspectKey("org", "contact", id, "related"), "structure"],
    recordAspectKey("org", "contact", id, "discussion"),
    recordAspectKey("org", "contact", id, "attachments"),
  ];
  const reads = await readsAfter(
    { action: "updateContact", organizationId: "org", entityId: id, notes: "Prefers mornings" },
    [...changed, ...unchanged],
  );
  expect(reads).toEqual([1, 1, 0, 0, 0]);
});

test("an affiliation change still refreshes the contact's related records", async () => {
  const related = [...recordAspectKey("org", "contact", "contact", "related"), "structure"];
  const reads = await readsAfter(
    {
      action: "setAffiliation",
      organizationId: "org",
      contactEntityId: "contact",
      companyEntityId: "company",
      title: "",
      isPrimary: false,
    },
    [related],
  );
  expect(reads).toEqual([1]);
});
