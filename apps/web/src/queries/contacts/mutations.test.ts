import { hashKey, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { collectionOptions } from "../records/collection";
import { recordAspectKey } from "../records/keys";
import { testQueryClient } from "../test-support";
import { invalidateCompanyWrite, invalidateContactWrite } from "./mutations";
import { expect, test } from "bun:test";

async function readsAfter(
  write:
    | Parameters<typeof invalidateContactWrite>[2]
    | Parameters<typeof invalidateCompanyWrite>[2],
  keys: QueryKey[],
) {
  const client = testQueryClient();
  const reads = keys.map(() => 0);
  const hashes = keys.map((queryKey) => hashKey(queryKey));
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "fetch") return;
    const index = hashes.indexOf(event.query.queryHash);
    if (index >= 0) reads[index]!++;
  });
  const data = () => Object.assign([], { contacts: [], affiliations: [] });
  const stops = keys.map((queryKey) =>
    new QueryObserver(client, {
      queryKey,
      initialData: data(),
      staleTime: Infinity,
      queryFn: async () => data(),
    }).subscribe(() => {}),
  );
  try {
    if (write.action === "createCompany" || write.action === "updateCompany")
      await invalidateCompanyWrite(client, "org", write);
    else await invalidateContactWrite(client, "org", write);
    return reads;
  } finally {
    stops.forEach((stop) => stop());
    unsubscribe();
  }
}

const unrelated = [
  [...queryKeys.contacts("org"), "record", "someone"],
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

test("renaming a company refreshes directory labels and company search matches", async () => {
  const reads = await readsAfter(
    { action: "updateCompany", organizationId: "org", entityId: "company", name: "Acme" },
    [
      collectionOptions("org", "contacts").queryKey,
      collectionOptions("org", "contacts", "Acme").queryKey,
      collectionOptions("other", "contacts").queryKey,
    ],
  );
  expect(reads).toEqual([1, 1, 0]);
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
