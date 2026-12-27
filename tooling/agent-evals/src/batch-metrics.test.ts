import { observeBatches } from "./batch-metrics.ts";
import type { RunRecord } from "./runner.ts";
import { expect, test } from "bun:test";

test("batch observations retain failed attempts, approval outcomes and requested sizes", () => {
  const record: RunRecord = {
    scenario: "batch",
    model: "fixture",
    replies: [],
    questions: [],
    handoffs: [],
    memory: [],
    turns: [
      {
        status: "completed",
        envelope: "",
        text: "",
        ms: 0,
        nativeItems: [],
        nativeFailed: [],
        permissionPrompts: [],
        calls: [
          {
            tool: "create_projects",
            input: { records: [{ name: "A" }, { name: "B" }] },
            ok: true,
            bytes: 0,
            ms: 12,
          },
          {
            tool: "update_tasks",
            input: { updates: [{ recordId: "a" }] },
            ok: false,
            code: "CONFLICT",
            bytes: 0,
            ms: 3,
          },
          {
            tool: "delete_records",
            input: { recordIds: ["a", "b"] },
            ok: false,
            code: "APPROVAL_PENDING",
            approved: true,
            bytes: 0,
            ms: 2,
          },
          {
            tool: "delete_records",
            input: { recordIds: ["c"] },
            ok: false,
            code: "APPROVAL_PENDING",
            approved: false,
            bytes: 0,
            ms: 4,
          },
          {
            tool: "delete_records",
            input: { recordIds: ["d"] },
            ok: false,
            code: "APPROVAL_PENDING",
            bytes: 0,
            ms: 5,
          },
          { tool: "list_tasks", input: {}, ok: true, bytes: 0, ms: 9 },
          { tool: "reply", input: { text: "Done." }, ok: true, bytes: 0, ms: 1 },
          {
            tool: "update_record_links",
            input: {
              updates: [
                { recordId: "a", linked: true },
                { recordId: "b", linked: false },
              ],
            },
            ok: true,
            bytes: 0,
            ms: 6,
          },
          {
            tool: "get_records",
            input: { recordIds: ["a", "b", "c"], projection: "header" },
            ok: true,
            bytes: 0,
            ms: 7,
          },
          {
            tool: "update_tasks",
            input: { recordIds: ["a", "b"], changes: { priority: "urgent" } },
            ok: true,
            bytes: 0,
            ms: 8,
          },
          {
            tool: "update_custom_rows",
            input: {
              patch: {
                rows: [
                  { rowId: "a", expectedVersion: 1 },
                  { rowId: "b", expectedVersion: 1 },
                ],
                set: { field: "value" },
              },
            },
            ok: true,
            bytes: 0,
            ms: 9,
          },
          {
            tool: "share_records",
            input: {
              updates: [
                { recordId: "a", actorId: "person" },
                { recordId: "b", actorId: "person" },
              ],
            },
            ok: false,
            code: "DENIED",
            bytes: 0,
            ms: 10,
          },
        ],
      },
    ],
  };
  expect(observeBatches(record)).toEqual([
    {
      tool: "create_projects",
      requestedItems: 2,
      executed: true,
      pending: false,
      milliseconds: 12,
    },
    { tool: "update_tasks", requestedItems: 1, executed: false, pending: false, milliseconds: 3 },
    {
      tool: "delete_records",
      requestedItems: 2,
      executed: true,
      pending: false,
      approved: true,
      milliseconds: 2,
    },
    {
      tool: "delete_records",
      requestedItems: 1,
      executed: false,
      pending: false,
      approved: false,
      milliseconds: 4,
    },
    { tool: "delete_records", requestedItems: 1, executed: false, pending: true, milliseconds: 5 },
    {
      tool: "update_record_links",
      requestedItems: 2,
      executed: true,
      pending: false,
      milliseconds: 6,
    },
    { tool: "get_records", requestedItems: 3, executed: true, pending: false, milliseconds: 7 },
    { tool: "update_tasks", requestedItems: 2, executed: true, pending: false, milliseconds: 8 },
    {
      tool: "update_custom_rows",
      requestedItems: 2,
      executed: true,
      pending: false,
      milliseconds: 9,
    },
    { tool: "share_records", requestedItems: 2, executed: false, pending: false, milliseconds: 10 },
  ]);
});
