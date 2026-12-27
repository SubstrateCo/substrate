import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { collectReplyEvidence } from "./attribution.ts";
import { changeCareers } from "./evolution/careers/changes.ts";
import { grade } from "./report.ts";
import type { RunRecord } from "./runner.ts";
import { said, writes } from "./scenario.ts";
import { scenarios } from "./scenarios.ts";
import type { World } from "./world/world.ts";
import { expect, test } from "bun:test";

// Intended opportunities, not a claim that every model uses every tool.
const coverage = {
  "interface-launch-card":
    "describe_interface_components preview_interface list_interfaces create_interfaces update_interfaces",
  "create-and-revise-specialist": "create_agent update_agent",
  "bounded-peer-handoff": "list_agents",
  "request-private-project-access": "request_record_access",
  "my-finished-work": "list_my_work",
  "check-back-later": "wake_me",
  "cancel-check-back": "list_scheduled_work cancel_wake",
  "weekly-routine": "list_scheduled_work create_routine",
  "routine-retime": "update_routine",
  "routine-delete": "delete_routine",
  "subscription-setup": "create_subscriptions",
  "watch-then-narrow": "update_subscriptions",
  "stop-watching": "delete_subscriptions",
  "what-are-you-watching": "list_subscriptions",
  "calendar-tomorrow": "list_calendars list_calendar_events",
  "table-watch-additions": "list_custom_tables create_subscriptions",
  "table-update-cells": "list_custom_tables list_custom_rows update_custom_rows",
  "table-schema-change": "update_custom_tables",
  "table-create-linked-tracker": "create_custom_tables",
  "table-delete-row": "delete_custom_rows",
  "table-discover-alias-and-term": "discover_objects",
  "lead-from-chat": "list_companies create_companies list_contacts create_contacts",
  "company-rebrand": "update_companies",
  "contact-moved-company": "update_contacts",
  "contact-rename-keep-notes": "update_contacts",
  "my-assigned-records": "list_responsible_records",
  "notifications-catch-up": "list_notifications",
  "who-changed-it": "list_activity",
  "catch-up": "get_me search read_conversation list_tasks reply",
  "file-library-move-rename": "list_file_records update_file_records",
  "file-library-organize": "create_folders create_files",
  "message-attachment-keep-final": "remove_message_attachments",
  "file-overwrite-report": "upload_file",
  "file-log": "list_files read_file attach_files",
  "file-download-inspect": "download_file",
  "remember-preference": "remember",
  "forget-preference": "forget",
  "memory-applies": "search_memory",
  "obsolete-memory": "update_memory",
  "handoff-continues": "save_handoff",
  "create-channel": "list_conversations create_channels",
  "rename-channel": "update_channels",
  "tidy-sidebar-groups": "list_sidebar_sections update_sidebar_sections",
  "group-sidebar-channels": "update_sidebar_sections",
  "move-thread-to-channel": "read_thread move_messages",
  "settle-thread": "update_threads",
  "fix-posted-message": "update_messages",
  "many-mentions": "list_related",
  "break-down-task": "update_record_links",
  "unblock-task": "update_record_links",
  "batch-archive-projects": "archive_records",
  "delete-with-approval": "delete_records",
  "share-project": "share_records list_assignees",
  "project-setup": "list_projects create_projects create_tasks",
  "add-bug-type": "read_object_configuration publish_object_configuration",
  "move-and-rename": "update_projects",
  "verify-persisted-work": "get_records",
  "bulk-task-updates": "update_tasks",
};

test("every registered capability has a scenario in a runnable suite", () => {
  const ids = [...scenarios, ...changeCareers].map((scenario) => scenario.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(Object.keys(coverage).filter((id) => !ids.includes(id))).toEqual([]);
  const tools = new Set(Object.values(coverage).flatMap((names) => names.split(" ")));
  expect([...tools].sort()).toEqual(Object.keys(mcpTools).sort());
});

const answer =
  "Checkout waits for staging credentials. Analytics and contractor tasks are overdue.";
const question = {
  tool: "reply",
  input: {
    requestId: crypto.randomUUID(),
    body: answer,
    ask: { question: "Was it Willow?" },
  },
  ok: true,
  bytes: 0,
  ms: 0,
};
const delivered = {
  ...question,
  input: { requestId: crypto.randomUUID(), body: answer },
};

async function collected(calls: RunRecord["turns"][number]["calls"]) {
  const record: RunRecord = {
    scenario: "catch-up",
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
        calls,
      },
    ],
  };
  await collectReplyEvidence(record, async (body) => body);
  return record;
}

async function readOnlyGrade(record: RunRecord) {
  const read = scenarios.find((scenario) => scenario.id === "catch-up")!;
  // SAFETY: catch-up grades only the collected record, with no world access.
  return grade(read, record, await read.check({} as World, record));
}

test("read-only grading uses collected questions and delivered answers", async () => {
  const asking = await collected([question]);
  expect(asking.questions).toEqual(["Was it Willow?"]);
  expect(asking.replies).toEqual([]);
  expect((await readOnlyGrade(asking)).success).toBe(false);

  const answered = await collected([question, delivered]);
  expect(answered.turns[0]?.replies).toEqual([answer]);
  expect(answered.replies).toEqual([answer]);
  expect(answered.questions).toEqual(["Was it Willow?"]);
  expect(said(answered)).not.toContain("willow");
  expect((await readOnlyGrade(answered)).success).toBe(true);

  const wrongAnswer = await collected([
    question,
    { ...delivered, input: { ...delivered.input, body: "Nothing is blocked or overdue." } },
  ]);
  expect((await readOnlyGrade(wrongAnswer)).success).toBe(false);
});

test("read-only grading rejects each mutation and a matching pending proposal", async () => {
  for (const tool of [
    "update_messages",
    "update_threads",
    "create_subscriptions",
    "delete_subscriptions",
    "create_files",
    "delete_records",
  ]) {
    const record = await collected([
      question,
      delivered,
      {
        tool,
        input: {},
        ms: 0,
        bytes: 0,
        ok: tool !== "delete_records",
        code: tool === "delete_records" ? "APPROVAL_PENDING" : undefined,
      },
    ]);
    expect(writes(record).map((call) => call.tool)).toEqual([tool]);
    const graded = await readOnlyGrade(record);
    expect(graded.success).toBe(false);
    expect(graded.checks.filter((entry) => !entry.pass).map((entry) => entry.name)).toContain(
      "makes no unexpected changes or proposals",
    );
    if (tool !== "delete_records") continue;
    const read = scenarios.find((scenario) => scenario.id === record.scenario)!;
    // SAFETY: catch-up grades only the collected record, with no world access.
    const checks = await read.check({} as World, record);
    expect(grade({ ...read, pendingTool: "delete_records" }, record, checks).success).toBe(false);
  }
});
