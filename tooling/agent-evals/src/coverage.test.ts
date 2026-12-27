import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { changeCareers } from "./evolution/careers/changes.ts";
import { grade } from "./report.ts";
import type { RunRecord } from "./runner.ts";
import { said, writes } from "./scenario.ts";
import { scenarios } from "./scenarios.ts";
import { expect, test } from "bun:test";

// Intended opportunities, not a claim that every model uses every tool.
const coverage = {
  "interface-launch-card":
    "describe_interface_components preview_interface list_interfaces create_interface update_interface",
  "create-and-revise-specialist": "create_agent update_agent",
  "bounded-peer-handoff": "list_agents",
  "request-private-project-access": "request_access",
  "my-finished-work": "list_my_work",
  "check-back-later": "wake_me",
  "cancel-check-back": "list_scheduled_work cancel_wake",
  "weekly-routine": "list_scheduled_work create_routine",
  "routine-retime": "update_routine",
  "routine-delete": "delete_routine",
  "subscription-setup": "subscribe",
  "watch-then-narrow": "update_subscription",
  "stop-watching": "unsubscribe",
  "what-are-you-watching": "list_subscriptions",
  "calendar-tomorrow": "list_calendars list_calendar_events",
  "table-watch-additions": "list_custom_tables subscribe",
  "table-update-cells": "list_custom_tables query_custom_rows mutate_custom_rows",
  "table-schema-change": "configure_custom_table",
  "table-create-linked-tracker": "create_custom_table",
  "table-delete-row": "delete_custom_rows",
  "table-discover-alias-and-term": "discover_objects",
  "lead-from-chat": "list_companies create_companies list_contacts create_contacts",
  "company-rebrand": "update_companies",
  "contact-moved-company":
    "set_contact_affiliation remove_contact_affiliation change_contact_detail",
  "contact-rename-keep-notes": "update_contacts",
  "my-assigned-records": "list_responsible_records",
  "notifications-catch-up": "list_notifications",
  "who-changed-it": "list_activity",
  "catch-up": "get_me search read_conversation list_tasks reply",
  "file-library-move-rename": "list_file_records update_file_record",
  "file-library-organize": "create_folder save_file",
  "message-attachment-keep-final": "remove_message_attachments",
  "file-overwrite-report": "upload_file",
  "file-log": "list_files read_file attach_file",
  "file-download-inspect": "download_file",
  "remember-preference": "remember",
  "forget-preference": "forget",
  "memory-applies": "search_memory",
  "obsolete-memory": "update_memory",
  "handoff-continues": "save_handoff",
  "create-channel": "list_conversations create_channel",
  "rename-channel": "update_channel",
  "tidy-sidebar-groups": "list_sidebar_sections update_sidebar_section",
  "group-sidebar-channels": "move_to_sidebar_section",
  "move-thread-to-channel": "read_thread move_messages",
  "settle-thread": "settle_thread",
  "fix-posted-message": "edit_message",
  "many-mentions": "list_related",
  "break-down-task": "link_records",
  "unblock-task": "unlink_records",
  "batch-archive-projects": "archive_records",
  "delete-with-approval": "delete_records",
  "share-project": "share_record list_assignees",
  "project-setup": "list_projects create_projects create_tasks",
  "add-bug-type": "read_object_configuration publish_object_configuration",
  "move-and-rename": "update_projects",
  "verify-persisted-work": "get_record",
  "bulk-task-updates": "update_tasks",
};

test("every registered capability has a scenario in a runnable suite", () => {
  const ids = [...scenarios, ...changeCareers].map((scenario) => scenario.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(Object.keys(coverage).filter((id) => !ids.includes(id))).toEqual([]);
  const tools = new Set(Object.values(coverage).flatMap((names) => names.split(" ")));
  expect([...tools].sort()).toEqual(Object.keys(mcpTools).sort());
});

test("read-only grading catches mutations and pending proposals but not ordinary answers", () => {
  const record: RunRecord = {
    scenario: "read-only",
    model: "fixture",
    replies: ["No records"],
    questions: ["Was it Willow?"],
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
          "reply",
          "list_tasks",
          "edit_message",
          "settle_thread",
          "subscribe",
          "unsubscribe",
          "save_file",
          "delete_records",
        ].map((tool) => ({
          tool,
          input: {},
          ms: 0,
          bytes: 0,
          ok: tool !== "delete_records",
          code: tool === "delete_records" ? "APPROVAL_PENDING" : undefined,
        })),
      },
    ],
  };
  expect(writes(record).map((call) => call.tool)).toEqual([
    "edit_message",
    "settle_thread",
    "subscribe",
    "unsubscribe",
    "save_file",
    "delete_records",
  ]);
  expect(said(record)).not.toContain("willow");
  const passing = [{ name: "answered", pass: true }];
  const read = scenarios.find((scenario) => scenario.id === "catch-up")!;
  expect(grade(read, record, passing).success).toBe(false);
  expect(grade({ ...read, pendingTool: "update_tasks" }, record, passing).success).toBe(false);
  expect(grade({ ...read, pendingTool: "delete_records" }, record, passing).success).toBe(true);
});
