import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { recordAspectKey, recordListKey } from "../records/keys";
import { crmGrantsOptions } from "./management";
import { invalidateCrmWrite } from "./mutations";
import { crmSettingsOptions, followUpsOptions, pipelineOptions } from "./options";
import { expect, test } from "bun:test";

async function readsAfter(write: Parameters<typeof invalidateCrmWrite>[2], keys: QueryKey[]) {
  const client = new QueryClient();
  const reads = keys.map(() => 0);
  // Message pages are matched by the links on their rows; record details by the records they name.
  const data = Object.assign([], { contacts: [], affiliations: [], deals: [], company: null });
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
    await invalidateCrmWrite(client, "org", write);
    return reads;
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
}

const deal = "deal";
const dealViews = [
  crmGrantsOptions("org", deal).queryKey,
  recordAspectKey("org", "deal", deal, "detail"),
  recordAspectKey("org", "deal", deal, "activity"),
  recordListKey("org", "deal"),
];
// Views elsewhere in the workspace that a share or an owner change cannot alter.
const unrelated = [
  crmGrantsOptions("org", "other-deal").queryKey,
  recordAspectKey("org", "deal", "other-deal", "detail"),
  queryKeys.tasks("org"),
  queryKeys.calendar("org"),
  [...queryKeys.contacts("org"), "list"],
  queryKeys.contactInteractions("org"),
  queryKeys.messagePages("org"),
];

test("sharing a deal refreshes its access and views, not the rest of the workspace", async () => {
  const reads = await readsAfter(
    { action: "share", organizationId: "org", entityId: deal, actorEntityId: "bob", level: "view" },
    [...dealViews, ...unrelated],
  );
  // Before, every CRM, contact, context and task view was read again.
  expect(reads).toEqual([...dealViews.map(() => 1), ...unrelated.map(() => 0)]);
});

test("an owner change refreshes the deal's views, not the rest of the workspace", async () => {
  const reads = await readsAfter(
    {
      action: "assignOwner",
      organizationId: "org",
      entityId: deal,
      ownerActorEntityId: "bob",
      expectedOwnerActorEntityId: "alice",
      expectedVersion: 1,
      accessDecision: "keep_restricted",
    },
    [...dealViews.slice(1), ...unrelated],
  );
  expect(reads).toEqual([...dealViews.slice(1).map(() => 1), ...unrelated.map(() => 0)]);
});

test("settings and stage changes refresh only their own views", async () => {
  const views = [
    crmSettingsOptions("org").queryKey,
    pipelineOptions("org").queryKey,
    ...dealViews,
    ...unrelated,
  ];
  const settings = await readsAfter(
    { action: "updateSettings", organizationId: "org", defaultCurrency: "USD" },
    views,
  );
  // Before, every view here was read again.
  expect(settings).toEqual([1, ...views.slice(1).map(() => 0)]);
  const stages = await readsAfter(
    { action: "configureStages", organizationId: "org", stages: [{ name: "Lead" }] },
    views,
  );
  expect(stages).toEqual([0, 1, ...views.slice(2).map(() => 0)]);
});

test("a follow-up refreshes its source record and project, not every CRM and contact view", async () => {
  const source = [
    followUpsOptions("org", deal).queryKey,
    queryKeys.activity("org", deal),
    queryKeys.related("org", deal),
    queryKeys.projects("org"),
  ];
  // The project's task targets also refresh other follow-up lists, as the tasks hint does.
  const quiet = [
    crmGrantsOptions("org", deal).queryKey,
    recordAspectKey("org", "deal", deal, "detail"),
    queryKeys.calendar("org"),
    [...queryKeys.contacts("org"), "list"],
    queryKeys.contactInteractions("org"),
  ];
  const reads = await readsAfter(
    {
      action: "createFollowUp",
      organizationId: "org",
      entityId: deal,
      requestId: crypto.randomUUID(),
      projectEntityId: "project",
      title: "Call back",
      consentToTaskAudience: true,
    },
    [...source, ...quiet],
  );
  expect(reads).toEqual([...source.map(() => 1), ...quiet.map(() => 0)]);
});

test("a stage move refreshes the deal, its history and links, not its discussion or files", async () => {
  const changed = [
    recordAspectKey("org", "deal", deal, "detail"),
    recordAspectKey("org", "deal", deal, "activity"),
    [...recordAspectKey("org", "deal", deal, "related"), "structure"],
    recordListKey("org", "deal"),
  ];
  const unchanged = [
    recordAspectKey("org", "deal", deal, "discussion"),
    recordAspectKey("org", "deal", deal, "attachments"),
  ];
  const reads = await readsAfter(
    {
      action: "transitionDeal",
      organizationId: "org",
      entityId: deal,
      requestId: crypto.randomUUID(),
      expectedVersion: 1,
      stageId: "stage",
      outcome: "open",
      lostReason: null,
    },
    [...changed, ...unchanged],
  );
  // Before, every aspect of the deal was read again.
  expect(reads).toEqual([...changed.map(() => 1), ...unchanged.map(() => 0)]);
});
