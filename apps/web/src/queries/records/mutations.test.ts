import { hashKey, QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { contactsOptions, companiesOptions } from "../contacts/options";
import { queryKeys } from "../keys";
import { recordAspectKey, recordListKey } from "./keys";
import { refreshAfterRecordWrite } from "./mutations";
import { expect, test } from "bun:test";

async function readsAfter(write: Parameters<typeof refreshAfterRecordWrite>[3], keys: QueryKey[]) {
  const client = new QueryClient();
  const reads = keys.map(() => 0);
  const hashes = keys.map((queryKey) => hashKey(queryKey));
  // Each fetch the cache starts counts as one read of its key.
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "fetch") return;
    const index = hashes.indexOf(event.query.queryHash);
    if (index >= 0) reads[index]!++;
  });
  // Message pages are matched by the links on their rows, so every key holds an empty list; record
  // details by the records they name, so the list also carries empty name lists.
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

// Views that a new contact or company cannot change: it has no deals, tasks or messages yet.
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
    [contactsOptions("org").queryKey, ...unrelated],
  );
  // Before, every contact, CRM, context and task view was read again.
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
    [companiesOptions("org").queryKey, contactsOptions("org").queryKey, ...unrelated],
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
  // Before, every aspect of the contact was read again.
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
