import { QueryClient } from "@tanstack/react-query";

import { recordWriteTargets, refreshRecordWrite } from "./invalidation";
import { queryKeys } from "@/queries/keys";
import { describe, expect, test } from "bun:test";

const scope = { userId: "user-1", organizationId: "workspace-1" };
const domain = (name: string) => queryKeys.domain(scope, name);
const messageContext = [...domain("messaging"), "context"];

describe("records write refresh", () => {
  test("a task status change refreshes only the task views and follow-ups: one domain, no messaging or search", () => {
    const targets = recordWriteTargets(scope, {
      family: "tasks",
      action: "updateTask",
      fields: ["status"],
    });
    expect(targets).toEqual({ invalidate: [domain("tasks")], reset: [], followUps: true });
  });

  test("a deal rename refreshes CRM, contacts, message context and search, and nothing else", () => {
    expect(recordWriteTargets(scope, { family: "crm", action: "updateDeal" })).toEqual({
      invalidate: [domain("crm"), domain("contacts"), messageContext, domain("search")],
      reset: [],
      followUps: false,
    });
  });

  test("a record link refreshes only the two records' related groups", () => {
    expect(
      recordWriteTargets(scope, { family: "links", entityIds: ["a", "b"] }).invalidate,
    ).toEqual([
      [...queryKeys.detail(scope, "crm", "a"), "related"],
      [...queryKeys.detail(scope, "crm", "b"), "related"],
    ]);
  });

  test("a deleted task drops what may show it and keeps other apps' data", async () => {
    const client = new QueryClient();
    const kept = [domain("agent-work"), [...domain("messaging"), "conversations", null]];
    const dropped = [
      [...domain("tasks"), "detail", "p"],
      [...messageContext, "c", ["m"]],
      [...domain("search"), "q"],
    ];
    const followUps = [...queryKeys.detail(scope, "crm", "deal"), "follow-ups"];
    for (const key of [...kept, ...dropped, followUps]) client.setQueryData(key, "loaded");

    await refreshRecordWrite(client, scope, { family: "tasks", action: "deleteTask" });

    for (const key of dropped) expect(client.getQueryData(key)).toBeUndefined();
    for (const key of kept) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    expect(client.getQueryState(followUps)?.isInvalidated).toBe(true);
    client.clear();
  });

  test("never touches another account or workspace", async () => {
    const client = new QueryClient();
    const other = [
      queryKeys.domain({ ...scope, organizationId: "workspace-2" }, "crm"),
      queryKeys.domain({ ...scope, userId: "user-2" }, "crm"),
    ];
    for (const key of other) client.setQueryData(key, "loaded");
    await refreshRecordWrite(client, scope, { family: "contacts", action: "createContact" });
    for (const key of other) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    client.clear();
  });
});
