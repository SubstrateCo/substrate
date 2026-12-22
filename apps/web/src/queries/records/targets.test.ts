import { QueryClient, QueryObserver } from "@tanstack/react-query";

import {
  calendarEventOptions,
  calendarEventsOptions,
  calendarSettingsOptions,
  contactMeetingsOptions,
  interactionSourcesOptions,
  providerCalendarsOptions,
} from "../calendar/options";
import { companyOptions } from "../contacts/options";
import { interactionsOptions, interactionProfileOptions } from "../context/interactions";
import { filePreviewOptions } from "../files/library";
import { queryKeys } from "../keys";
import { realtimeQueryTargets } from "../realtime/cache";
import { collectionOptions } from "./collection";
import { invalidateRecord } from "./invalidation";
import { recordAspectKey, recordListKey } from "./keys";
import { expect, mock, test } from "bun:test";

test("a file detail hint replaces an already viewed preview without refreshing other files", async () => {
  const client = new QueryClient();
  const preview = filePreviewOptions("org", "file").queryKey;
  const untouched = [
    filePreviewOptions("org", "other").queryKey,
    filePreviewOptions("other", "file").queryKey,
  ];
  for (const key of [preview, ...untouched])
    client.setQueryData(key, { text: "old", truncated: false, image: false });
  const read = mock(async () => ({ text: "new", truncated: false, image: false }));
  const stop = new QueryObserver(client, {
    queryKey: preview,
    staleTime: Infinity,
    queryFn: read,
  }).subscribe(() => {});
  try {
    await invalidateRecord(client, "org", "file", "file", ["detail"]);
    expect(client.getQueryData(preview)).toEqual({
      text: "new",
      truncated: false,
      image: false,
    });
    expect(read).toHaveBeenCalledTimes(1);
    for (const key of untouched) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
      expect(client.getQueryData(key)).toEqual({ text: "old", truncated: false, image: false });
    }
  } finally {
    stop();
    client.clear();
  }
});

test("interaction changes refresh participant histories and rollups in the same workspace", async () => {
  const client = new QueryClient();
  const changed = [
    interactionsOptions("org", "contact").queryKey,
    interactionProfileOptions("org", "company", "company").queryKey,
  ];
  const other = interactionsOptions("other", "contact").queryKey;
  for (const key of [...changed, other]) client.setQueryData(key, []);
  try {
    await invalidateRecord(client, "org", "contact_interaction", "interaction", ["detail"]);
    for (const key of changed) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});

test("record hints map only the named aspects of one record", () => {
  const targets = realtimeQueryTargets(
    {
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "records",
      entityType: "deal",
      entityId: "deal",
      location: null,
      aspects: ["activity", "related", "attachments", "discussion"],
    },
    "user",
  );
  expect(targets).toEqual([
    { queryKey: queryKeys.activity("org", "deal") },
    { queryKey: queryKeys.related("org", "deal") },
    { queryKey: queryKeys.recordAttachments("org", "deal") },
    { queryKey: queryKeys.recordDiscussion("org", "deal") },
    { queryKey: [...queryKeys.crm("org"), "follow-ups", "deal"] },
    { queryKey: [...queryKeys.crm("org"), "timeline", "deal"] },
  ]);
});

test("record invalidation leaves other records, aspects and workspaces fresh", async () => {
  const client = new QueryClient();
  const changed = queryKeys.activity("org", "one");
  const untouched = [
    queryKeys.activity("org", "two"),
    queryKeys.activity("other", "one"),
    queryKeys.related("org", "one"),
    queryKeys.crmRecord("org", "deals", "one"),
  ];
  for (const key of [changed, ...untouched]) client.setQueryData(key, []);
  try {
    await invalidateRecord(client, "org", "deal", "one", ["activity"]);
    expect(client.getQueryState(changed)?.isInvalidated).toBe(true);
    for (const key of untouched) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});

test("child details use their actual container and never treat a deal as a project", () => {
  expect(recordAspectKey("org", "task", "task", "detail", "project")).toEqual(
    queryKeys.project("org", "project"),
  );
  expect(recordAspectKey("org", "deal", "deal", "detail", "deal")).toEqual(
    queryKeys.crmRecord("org", "deals", "deal"),
  );
  expect(recordAspectKey("org", "table_row", "row", "detail", "table")).toEqual([
    ...queryKeys.tables("org"),
    "row",
    "row",
  ]);
});

test("company hints reach the core company queries, not CRM account keys", () => {
  expect(recordListKey("org", "company")).toEqual(
    collectionOptions("org", "companies").queryKey.slice(0, 4),
  );
  expect(recordAspectKey("org", "company", "company", "detail")).toEqual(
    companyOptions("org", "company").queryKey,
  );
});

test("responsibility changes refresh My work only in the affected workspace", async () => {
  const client = new QueryClient();
  const same = [...queryKeys.responsible("org"), "task"];
  const other = [...queryKeys.responsible("other"), "task"];
  client.setQueryData(same, []);
  client.setQueryData(other, []);
  try {
    await invalidateRecord(client, "org", "task", "task", ["detail"], "project");
    expect(client.getQueryState(same)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});

test("a task detail hint refreshes that task's own read and its project, not another task's read", async () => {
  const client = new QueryClient();
  const changed = [queryKeys.task("org", "task"), queryKeys.project("org", "project")];
  const other = queryKeys.task("org", "other");
  for (const key of [...changed, other]) client.setQueryData(key, {});
  try {
    await invalidateRecord(client, "org", "task", "task", ["detail"], "project");
    for (const key of changed) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});

test("related hints refresh both paged record groups and the message context", async () => {
  const client = new QueryClient();
  const related = queryKeys.related("org", "row");
  const keys = [related, [...related, "structure"], [...related, "links"]];
  for (const key of keys) client.setQueryData(key, []);
  try {
    await invalidateRecord(client, "org", "table_row", "row", ["related"], "table");
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  } finally {
    client.clear();
  }
});

test("a related interaction refreshes its company's rollup without refreshing another company", async () => {
  const client = new QueryClient();
  const changed = queryKeys.contactRecord("org", "timeline", "company");
  const other = queryKeys.contactRecord("org", "timeline", "other");
  client.setQueryData(changed, []);
  client.setQueryData(other, []);
  try {
    await invalidateRecord(client, "org", "company", "company", ["related"]);
    expect(client.getQueryState(changed)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});

test("calendar record hints never read the provider's calendar list", async () => {
  const client = new QueryClient();
  const range = { from: "2026-12-01", until: "2026-12-08" };
  const events = [
    calendarEventsOptions("org", range).queryKey,
    contactMeetingsOptions("org", "contact").queryKey,
    interactionSourcesOptions("org", ["interaction"]).queryKey,
  ];
  const event = calendarEventOptions("org", "event").queryKey;
  const settings = calendarSettingsOptions("org").queryKey;
  const provider = providerCalendarsOptions("org", "account").queryKey;
  const invalidated = () =>
    [...events, event, settings, provider].map((key) => !!client.getQueryState(key)?.isInvalidated);
  const reset = () => {
    for (const key of [...events, settings, provider]) client.setQueryData(key, []);
    client.setQueryData([...event], { interactions: [], attendees: [] });
  };
  try {
    reset();
    await invalidateRecord(client, "org", "calendar_event", "event", ["detail"]);
    expect(invalidated()).toEqual([true, true, true, true, false, false]);
    client.clear();
    reset();
    await invalidateRecord(client, "org", "calendar", "calendar", ["detail"]);
    expect(invalidated()).toEqual([true, true, true, false, true, false]);
  } finally {
    client.clear();
  }
});

test("table activity alone does not invalidate row data", async () => {
  const client = new QueryClient();
  const keys = [
    [...queryKeys.tables("org"), "rows", { tableId: "table" }],
    [...queryKeys.tables("org"), "row", "row"],
  ];
  for (const key of keys) client.setQueryData(key, { tableEntityId: "table" });
  try {
    await invalidateRecord(client, "org", "table", "table", ["activity"]);
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});
