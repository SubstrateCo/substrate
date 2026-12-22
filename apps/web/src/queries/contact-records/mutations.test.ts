import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { recordAspectKey } from "../records/keys";
import { invalidateContactRecordWrite } from "./mutations";
import { followUpsOptions } from "./options";
import { expect, test } from "bun:test";

async function readsAfter(
  write: Parameters<typeof invalidateContactRecordWrite>[2],
  keys: QueryKey[],
) {
  const client = new QueryClient();
  const reads = keys.map(() => 0);
  const data = { contacts: [], affiliations: [] };
  const stops = keys.map((queryKey, i) => {
    const read = async () => {
      reads[i]!++;
      return data;
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: data,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  try {
    await invalidateContactRecordWrite(client, "org", write);
    return reads;
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
}

test("a follow-up refreshes the source and project while keeping contact lists cached", async () => {
  const contact = "contact";
  const source = [
    followUpsOptions("org", contact).queryKey,
    followUpsOptions("org", "other-source").queryKey,
    queryKeys.activity("org", contact),
    queryKeys.related("org", contact),
    queryKeys.projects("org"),
  ];
  const quiet = [
    recordAspectKey("org", "contact", contact, "detail"),
    queryKeys.calendar("org"),
    [...queryKeys.contacts("org"), "list"],
    queryKeys.contactInteractions("org"),
  ];
  const reads = await readsAfter(
    {
      action: "createFollowUp",
      organizationId: "org",
      entityId: contact,
      requestId: crypto.randomUUID(),
      projectEntityId: "project",
      title: "Call back",
      consentToTaskAudience: true,
    },
    [...source, ...quiet],
  );
  expect(reads).toEqual([...source.map(() => 1), ...quiet.map(() => 0)]);
});
