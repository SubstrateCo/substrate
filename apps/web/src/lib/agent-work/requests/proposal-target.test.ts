import type { ProposalAction } from "@substrate/contracts/agent-work";
import type { RecordLabel, RecordLabelType } from "@substrate/contracts/context/input";

import {
  proposalDetailTasks,
  proposalRecordIds,
  proposalTarget,
  proposalTargetDeleted,
  proposalTargetHidden,
  proposalTargetLoading,
  type ProposalLookups,
  type ProposalProject,
  type ProposalRecord,
} from "./proposal-target";
import { describe, expect, test } from "bun:test";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = {
  general: id(1),
  secretConversation: id(2),
  question: id(3),
  otherQuestion: id(4),
  launch: id(10),
  secretProject: id(11),
  copy: id(20),
  headline: id(21),
  orphan: id(22),
  unreadableParent: id(23),
  secretTask: id(24),
  discussionRoot: id(25),
  dana: id(30),
  lee: id(31),
  stranger: id(32),
  northwind: id(40),
  ada: id(42),
};

const label = (
  entry: string,
  type: RecordLabelType,
  title: string,
  place: { location?: string; conversationId?: string } = {},
): RecordLabel => ({
  id: entry,
  type,
  title,
  location: place.location ?? null,
  conversationId: place.conversationId ?? null,
});

const labels = new Map(
  [
    label(ids.general, "conversation", "General"),
    label(ids.question, "message", "Can we ship Friday?", { conversationId: ids.general }),
    label(ids.otherQuestion, "message", "Elsewhere", { conversationId: ids.secretConversation }),
    label(ids.launch, "project", "Launch"),
    label(ids.copy, "task", "Write copy", { location: ids.launch }),
    label(ids.headline, "task", "Headline", { location: ids.launch }),
    label(ids.orphan, "task", "Orphan", { location: ids.launch }),
    label(ids.dana, "actor", "Dana"),
    label(ids.lee, "actor", "Lee"),
    label(ids.northwind, "company", "Northwind"),
    label(ids.ada, "contact", "Ada Park"),
    label(id(50), "table", "Deals"),
  ].map((entry) => [entry.id, entry]),
);

const project: ProposalProject = {
  project: { entityId: ids.launch, name: "Launch" },
  tasks: [
    { entityId: ids.copy, title: "Write copy", parentTaskEntityId: null },
    { entityId: ids.headline, title: "Headline", parentTaskEntityId: ids.copy },
    { entityId: ids.orphan, title: "Orphan", parentTaskEntityId: ids.unreadableParent },
  ],
};

const lookups: ProposalLookups = {
  organizationId: "org",
  label: (entry) => labels.get(entry) ?? null,
  project: (projectId) => (projectId === ids.launch ? project : null),
};

const hidden = { access: "hidden" } as const;
const loading = { access: "loading" } as const;
const call = (tool: string, input: ProposalAction["input"]): ProposalAction => ({ tool, input });

test("table approval resolves field and rule IDs without requesting private record labels", () => {
  const action = call("update_custom_tables", {
    tableId: id(50),
    expectedSchemaVersion: 1,
    rules: [
      { id: id(51), name: "Open", filters: [{ fieldId: id(52), operator: "eq", value: false }] },
    ],
    actions: [{ id: id(53), name: "Close", ruleId: id(51), set: { [id(52)]: true } }],
  });
  expect(proposalRecordIds(action)).toEqual([id(50)]);
  const target = proposalTarget(action, {
    ...lookups,
    table: { columns: [{ id: id(52), name: "Closed", type: "checkbox" }] },
  });
  expect(proposalTargetHidden(target)).toBe(false);
  expect(target).toMatchObject({
    fields: expect.arrayContaining([
      expect.objectContaining({ text: "Closed" }),
      expect.objectContaining({ label: expect.stringContaining("Closed"), text: "Yes" }),
    ]),
  });
  expect(proposalTargetHidden(proposalTarget(action, { ...lookups, label: () => null }))).toBe(
    true,
  );
});

test("table configuration batches request all table labels but no schema field labels", () => {
  const action = call("update_custom_tables", {
    updates: [
      {
        tableId: id(50),
        expectedSchemaVersion: 1,
        columns: [
          {
            id: id(52),
            name: "Related",
            type: "record",
            types: ["table_row"],
            targetTableId: id(54),
          },
        ],
      },
      { tableId: id(54), expectedSchemaVersion: 2, name: "Renewals" },
    ],
  });
  expect(proposalRecordIds(action)).toEqual([id(50), id(54)]);
});

test("an agent edit previews the exact change without treating its private ID as a record", () => {
  const action: ProposalAction = {
    tool: "update_agent",
    input: { agentId: id(98), instructions: "" },
    agentReview: { kind: "update", name: "Research", instructions: "Check dates." },
  };
  expect(proposalRecordIds(action)).toEqual([]);
  const target = proposalTarget(action, lookups);
  expect(proposalTargetHidden(target)).toBe(false);
  expect(target).toMatchObject({ type: "agent", review: action.agentReview, instructions: "" });
});

test("attachment removal previews keep exact selections and block approval for hidden messages", () => {
  const attachments = [
    { messageId: ids.question, attachmentId: id(70), filename: "draft.mp4" },
    { messageId: ids.secretTask, attachmentId: id(71), filename: "draft.mp4" },
  ];
  const target = proposalTarget(call("remove_message_attachments", { attachments }), lookups);
  expect(target).toMatchObject({
    type: "remove_message_attachments",
    input: { attachments },
    messages: [{ access: "visible", label: "Can we ship Friday?" }, hidden],
  });
  expect(proposalTargetHidden(target)).toBe(true);
});

function expectOverlayRecord(record: ProposalRecord | null, entityId: string) {
  if (record?.access !== "visible") throw new Error("Expected a readable record");
  expect(record.link).toMatchObject({ to: ".", resetScroll: false });
  const search = record.link?.search;
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Resolve the router search union to verify the actual record destination.
  if (typeof search !== "function") throw new Error("Expected overlay search");
  expect(search({ workspaceId: "org", projectId: ids.launch, record: ids.ada })).toMatchObject({
    workspaceId: "org",
    projectId: ids.launch,
    record: entityId,
  });
}

describe("message moves", () => {
  test("name each message and the thread, and hide what the owner cannot open", () => {
    const target = proposalTarget(
      call("move_messages", {
        messageIds: [ids.question, ids.secretTask],
        to: "thread",
        threadId: ids.otherQuestion,
      }),
      lookups,
    );
    expect(target).toMatchObject({
      type: "move_messages",
      input: { to: "thread" },
      messages: [{ access: "visible", label: "Can we ship Friday?" }, hidden],
      thread: { access: "visible", label: "Elsewhere" },
    });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("a move out of a thread names no thread", () => {
    const target = proposalTarget(
      call("move_messages", { messageIds: [ids.question], to: "top_level" }),
      lookups,
    );
    expect(target).toMatchObject({ type: "move_messages", thread: null });
    expect(proposalTargetHidden(target)).toBe(false);
  });

  test("a move to another channel names the channel, and hides one the owner cannot open", () => {
    const visible = proposalTarget(
      call("move_messages", {
        messageIds: [ids.question],
        to: "channel",
        conversationId: ids.general,
      }),
      lookups,
    );
    expect(visible).toMatchObject({
      type: "move_messages",
      destination: { access: "visible", label: "General" },
    });
    expect(proposalTargetHidden(visible)).toBe(false);
    const secret = proposalTarget(
      call("move_messages", {
        messageIds: [ids.question],
        to: "channel",
        conversationId: ids.secretConversation,
      }),
      lookups,
    );
    expect(secret).toMatchObject({ type: "move_messages", destination: hidden });
    expect(proposalTargetHidden(secret)).toBe(true);
  });
});

describe("replies to another conversation", () => {
  test("name the conversation and thread with links", () => {
    const target = proposalTarget(
      call("reply", { body: "Yes", to: { conversationId: ids.general, threadId: ids.question } }),
      lookups,
    );
    expect(target).toMatchObject({
      type: "reply",
      input: { body: "Yes" },
      discussion: false,
      conversation: {
        access: "visible",
        label: "General",
        link: {
          to: "/messages",
          search: { workspaceId: "org", conversationId: ids.general, messageId: undefined },
        },
      },
      thread: {
        access: "visible",
        label: "Can we ship Friday?",
        link: {
          to: "/messages",
          search: { workspaceId: "org", conversationId: ids.general, messageId: ids.question },
        },
      },
    });
  });

  test("a conversation the viewer can't open hides its thread too and blocks approval", () => {
    const target = proposalTarget(
      call("reply", {
        body: "Yes",
        to: { conversationId: ids.secretConversation, threadId: ids.question },
      }),
      lookups,
    );
    expect(target).toMatchObject({ type: "reply", conversation: hidden, thread: hidden });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("a thread from another conversation is not the one the reply names", () => {
    const target = proposalTarget(
      call("reply", {
        body: "Yes",
        to: { conversationId: ids.general, threadId: ids.otherQuestion },
      }),
      lookups,
    );
    expect(target).toMatchObject({ conversation: { label: "General" }, thread: hidden });
  });

  test("a reply to a record's discussion names the record", () => {
    const target = proposalTarget(
      call("reply", { body: "Done", to: { recordId: ids.copy, threadId: ids.discussionRoot } }),
      lookups,
    );
    expect(target).toMatchObject({
      type: "reply",
      discussion: true,
      conversation: { access: "visible", label: "Write copy" },
      thread: null,
    });
    if (target.type !== "reply") throw new Error("Expected a reply preview");
    expectOverlayRecord(target.conversation, ids.copy);
    const secret = proposalTarget(
      call("reply", {
        body: "Done",
        to: { recordId: ids.secretTask, threadId: ids.discussionRoot },
      }),
      lookups,
    );
    expect(secret).toMatchObject({ discussion: true, conversation: hidden });
    expect(proposalTargetHidden(secret)).toBe(true);
  });

  test("a reply in the turn's own place shows its fields instead", () => {
    const target = proposalTarget(call("reply", { body: "Done" }), lookups);
    expect(target).toEqual({
      type: "generic",
      title: "Reply",
      fields: [{ label: "Body", kind: "text", text: "Done", markdown: false }],
    });
  });
});

describe("create-task calls", () => {
  test("every creation is previewed and a hidden source in a later record blocks approval", () => {
    const target = proposalTarget(
      call("create_tasks", {
        records: [
          { projectId: ids.launch, title: "Visible" },
          { projectId: ids.launch, title: "From hidden source", sourceMessageId: id(99) },
        ],
      }),
      lookups,
    );
    expect(target).toMatchObject({
      type: "create_tasks",
      entries: [
        { input: { title: "Visible" }, project: { label: "Launch" }, sourceMessage: null },
        { input: { title: "From hidden source" }, sourceMessage: hidden },
      ],
    });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("name the project, parent task, source message and assignee", () => {
    const target = proposalTarget(
      call("create_tasks", {
        records: [
          {
            projectId: ids.launch,
            title: "Subhead",
            parentTaskId: ids.copy,
            sourceMessageId: ids.question,
            assigneeActorId: ids.dana,
          },
        ],
      }),
      lookups,
    );
    expect(target).toMatchObject({
      type: "create_tasks",
      entries: [
        {
          input: { title: "Subhead" },
          project: { access: "visible", label: "Launch" },
          parentTask: {
            access: "visible",
            label: "Write copy",
          },
          sourceMessage: { access: "visible", label: "Can we ship Friday?" },
          assignee: { access: "visible", label: "Dana" },
        },
      ],
    });
    if (target.type !== "create_tasks") throw new Error("Expected a create-tasks preview");
    expectOverlayRecord(target.entries[0]!.parentTask, ids.copy);
  });

  test("a project the viewer can't open hides its parent task", () => {
    const target = proposalTarget(
      call("create_tasks", {
        records: [{ projectId: ids.secretProject, title: "X", parentTaskId: ids.copy }],
      }),
      lookups,
    );
    expect(target).toMatchObject({
      entries: [{ project: hidden, parentTask: hidden, sourceMessage: null }],
    });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("records that are still loading say so, and approval waits", () => {
    const target = proposalTarget(
      call("create_tasks", {
        records: [{ projectId: ids.launch, title: "X", parentTaskId: ids.copy }],
      }),
      { ...lookups, label: () => undefined },
    );
    expect(target).toMatchObject({ entries: [{ project: loading, parentTask: loading }] });
    expect(proposalTargetLoading(target)).toBe(true);
  });
});

describe("update-task calls", () => {
  test("shared batch patches preview each parent change without changing the stored call", () => {
    for (const parentTaskId of [ids.orphan, null]) {
      const action = call("update_tasks", {
        recordIds: [ids.headline, ids.copy],
        changes: { parentTaskId },
        returning: "ids",
      });
      const target = proposalTarget(action, lookups);
      expect(target).toMatchObject({
        type: "update_tasks",
        entries: [ids.headline, ids.copy].map((recordId) => ({
          input: { recordId, changes: { parentTaskId } },
          parentChanged: true,
          proposedParentTask: parentTaskId ? { access: "visible", label: "Orphan" } : null,
        })),
      });
      expect(action.input).not.toHaveProperty("updates");
      expect(proposalDetailTasks(action)).toEqual([ids.headline, ids.copy]);
    }
  });

  test("resolves the proposed parent separately from the existing parent", () => {
    const target = proposalTarget(
      call("update_tasks", {
        updates: [{ recordId: ids.headline, changes: { parentTaskId: ids.orphan } }],
      }),
      lookups,
    );
    expect(target).toMatchObject({
      entries: [
        {
          parentTask: { label: "Write copy" },
          parentChanged: true,
          proposedParentTask: { access: "visible", label: "Orphan" },
        },
      ],
    });
    expect(proposalTargetHidden(target)).toBe(false);
  });

  test("distinguishes parent removal, project-only moves and an unchanged parent", () => {
    const moves: ProposalAction["input"][] = [{ parentTaskId: null }, { projectId: ids.launch }];
    for (const changes of moves) {
      expect(
        proposalTarget(
          call("update_tasks", {
            updates: [{ recordId: ids.headline, changes }],
          }),
          lookups,
        ),
      ).toMatchObject({
        entries: [{ parentChanged: true, proposedParentTask: null }],
      });
    }
    expect(
      proposalTarget(
        call("update_tasks", {
          updates: [{ recordId: ids.headline, changes: { title: "New" } }],
        }),
        lookups,
      ),
    ).toMatchObject({ entries: [{ parentChanged: false }] });
  });

  test("a hidden, loading or deleted proposed parent blocks approval", () => {
    const action = call("update_tasks", {
      updates: [{ recordId: ids.headline, changes: { parentTaskId: ids.secretTask } }],
    });
    expect(proposalTargetHidden(proposalTarget(action, lookups))).toBe(true);
    expect(
      proposalTargetLoading(
        proposalTarget(action, {
          ...lookups,
          label: (id) => (id === ids.secretTask ? undefined : lookups.label(id)),
        }),
      ),
    ).toBe(true);
    expect(
      proposalTargetDeleted(
        proposalTarget(action, {
          ...lookups,
          deletedIds: [ids.secretTask],
        }),
      ),
    ).toBe(true);
  });

  test("find the exact task, its project and parent", () => {
    const action = call("update_tasks", {
      updates: [{ recordId: ids.headline, changes: { status: "completed" } }],
    });
    expect(proposalDetailTasks(action)).toEqual([ids.headline]);
    expect(proposalTarget(action, lookups)).toMatchObject({
      type: "update_tasks",
      entries: [
        {
          input: { changes: { status: "completed" } },
          task: { access: "visible", label: "Headline" },
          project: { access: "visible", label: "Launch" },
          parentTask: { access: "visible", label: "Write copy" },
          assignee: null,
          destination: null,
        },
      ],
    });
  });

  test("a move names the destination project, and a hidden one blocks approval", () => {
    const move = proposalTarget(
      call("update_tasks", {
        updates: [
          {
            recordId: ids.headline,
            changes: { projectId: ids.launch, parentTaskId: null },
          },
        ],
      }),
      lookups,
    );
    expect(move).toMatchObject({
      entries: [
        { task: { label: "Headline" }, destination: { access: "visible", label: "Launch" } },
      ],
    });
    expect(proposalTargetHidden(move)).toBe(false);
    const secret = proposalTarget(
      call("update_tasks", {
        updates: [{ recordId: ids.headline, changes: { projectId: ids.secretProject } }],
      }),
      lookups,
    );
    expect(secret).toMatchObject({ entries: [{ destination: hidden }] });
    expect(proposalTargetHidden(secret)).toBe(true);
  });

  test("an unreadable parent is hidden, not named", () => {
    const target = proposalTarget(
      call("update_tasks", { updates: [{ recordId: ids.orphan, changes: { title: "New" } }] }),
      lookups,
    );
    expect(target).toMatchObject({ entries: [{ task: { label: "Orphan" }, parentTask: hidden }] });
  });

  test("the project loads after the task's label, and approval waits", () => {
    const action = call("update_tasks", {
      updates: [{ recordId: ids.copy, changes: { title: "New" } }],
    });
    const target = proposalTarget(action, { ...lookups, project: () => undefined });
    expect(target).toMatchObject({
      entries: [{ task: { label: "Write copy" }, project: loading }],
    });
    expect(proposalTargetLoading(target)).toBe(true);
    expect(proposalTargetLoading(proposalTarget(action, lookups))).toBe(false);
  });

  test("approval is blocked while any named record is hidden from the owner", () => {
    const changes = { title: "New" };
    const visible = proposalTarget(
      call("update_tasks", { updates: [{ recordId: ids.copy, changes }] }),
      lookups,
    );
    const action = call("update_tasks", {
      updates: [
        { recordId: ids.copy, changes },
        { recordId: ids.secretTask, changes },
      ],
    });
    const secret = proposalTarget(action, lookups);
    expect(proposalTargetHidden(visible)).toBe(false);
    expect(secret).toMatchObject({
      entries: [{ task: { label: "Write copy" } }, { task: hidden, project: hidden }],
    });
    expect(proposalDetailTasks(action)).toEqual([ids.copy, ids.secretTask]);
    expect(proposalTargetHidden(secret)).toBe(true);
  });
});

describe("delete-records calls", () => {
  test("a batch names and links every task", () => {
    const input = { recordType: "task", recordIds: [ids.headline, ids.copy] };
    const action = call("delete_records", input);
    expect(proposalDetailTasks(action)).toEqual([]);
    const target = proposalTarget(action, lookups);
    expect(target).toMatchObject({
      type: "delete_records",
      input,
      records: [
        { access: "visible", label: "Headline" },
        { access: "visible", label: "Write copy" },
      ],
    });
    if (target.type !== "delete_records") throw new Error("Expected a delete-records preview");
    expectOverlayRecord(target.records[0]!, ids.headline);
    expectOverlayRecord(target.records[1]!, ids.copy);
  });

  test("a record the viewer can't open blocks approval", () => {
    const task = proposalTarget(
      call("delete_records", { recordType: "task", recordIds: [ids.headline, ids.secretTask] }),
      lookups,
    );
    expect(task).toMatchObject({
      type: "delete_records",
      records: [{ label: "Headline" }, hidden],
    });
    expect(proposalTargetHidden(task)).toBe(true);
    const project = proposalTarget(
      call("delete_records", { recordType: "project", recordIds: [ids.secretProject] }),
      lookups,
    );
    expect(proposalTargetHidden(project)).toBe(true);
  });

  test("projects use their declared type", () => {
    const project = proposalTarget(
      call("delete_records", { recordType: "project", recordIds: [ids.launch] }),
      lookups,
    );
    expect(project).toMatchObject({
      input: { recordType: "project" },
      records: [{ access: "visible", label: "Launch" }],
    });
  });

  test("a record that does not match the declared type is hidden", () => {
    const target = proposalTarget(
      call("delete_records", { recordType: "task", recordIds: [ids.launch] }),
      lookups,
    );
    expect(target).toMatchObject({ records: [hidden] });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("approval waits for every record label", () => {
    const target = proposalTarget(
      call("delete_records", { recordType: "task", recordIds: [ids.headline, ids.copy] }),
      {
        ...lookups,
        label: (id) => (id === ids.copy ? undefined : lookups.label(id)),
      },
    );
    expect(target).toMatchObject({
      records: [{ label: "Headline" }, loading],
    });
    expect(proposalTargetLoading(target)).toBe(true);
  });
});

describe("archive-record calls", () => {
  test("name the record and link it", () => {
    const project = proposalTarget(
      call("archive_records", { recordIds: [ids.launch], archived: true }),
      lookups,
    );
    expect(project).toMatchObject({
      type: "archive_records",
      input: { archived: true },
      entries: [
        { kind: "project", record: { access: "visible", label: "Launch", link: { to: "/tasks" } } },
      ],
    });
    expect(proposalTargetHidden(project)).toBe(false);
    const company = proposalTarget(
      call("archive_records", { recordIds: [ids.northwind], archived: true }),
      lookups,
    );
    const contact = proposalTarget(
      call("archive_records", { recordIds: [ids.ada], archived: false }),
      lookups,
    );
    expect(company).toMatchObject({
      entries: [
        { kind: "record", record: { access: "visible", label: "Northwind", link: { to: "." } } },
      ],
    });
    expect(contact).toMatchObject({
      input: { archived: false },
      entries: [{ record: { access: "visible", label: "Ada Park", link: { to: "." } } }],
    });
  });

  test("a record of a type the tool cannot archive is hidden", () => {
    const target = proposalTarget(
      call("archive_records", { recordIds: [ids.launch, ids.question], archived: true }),
      lookups,
    );
    expect(target).toMatchObject({
      type: "archive_records",
      entries: [{ kind: "project" }, { kind: "record", record: hidden }],
    });
    expect(proposalTargetHidden(target)).toBe(true);
  });
});

describe("share-record calls", () => {
  test("sharing and removing access name the record and the person", () => {
    const share = proposalTarget(
      call("share_records", { recordId: ids.launch, actorId: ids.dana, level: "edit" }),
      lookups,
    );
    const revoke = proposalTarget(
      call("share_records", { recordId: ids.launch, actorId: ids.lee, level: null }),
      lookups,
    );
    expect(share).toMatchObject({
      type: "share_records",
      entries: [
        {
          input: { level: "edit" },
          record: { access: "visible", label: "Launch" },
          person: { access: "visible", label: "Dana" },
        },
      ],
    });
    expect(revoke).toMatchObject({
      entries: [
        {
          input: { level: null },
          record: { access: "visible", label: "Launch" },
          person: { access: "visible", label: "Lee" },
        },
      ],
    });
  });

  test("a person the viewer can't see is hidden and blocks approval", () => {
    const target = proposalTarget(
      call("share_records", {
        updates: [{ recordId: ids.launch, actorId: ids.stranger, level: "view" }],
      }),
      lookups,
    );
    expect(target).toMatchObject({ entries: [{ person: hidden }] });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("a record of a type the tool cannot share is hidden", () => {
    const target = proposalTarget(
      call("share_records", {
        updates: [{ recordId: ids.ada, actorId: ids.lee, level: "view" }],
      }),
      lookups,
    );
    expect(target).toMatchObject({ type: "share_records", entries: [{ record: hidden }] });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("every share is previewed and a later hidden person blocks the batch", () => {
    const updates = [
      { recordId: ids.launch, actorId: ids.dana, level: "edit" },
      { recordId: id(50), actorId: ids.stranger, level: null },
    ];
    const action = call("share_records", { updates });
    const target = proposalTarget(action, lookups);
    expect(proposalRecordIds(action)).toEqual([ids.launch, ids.dana, id(50), ids.stranger]);
    expect(target).toMatchObject({
      type: "share_records",
      entries: [
        { input: updates[0], record: { label: "Launch" }, person: { label: "Dana" } },
        { input: updates[1], record: { label: "Deals" }, person: hidden },
      ],
    });
    expect(proposalTargetHidden(target)).toBe(true);
    expect(
      proposalTargetLoading(
        proposalTarget(action, {
          ...lookups,
          label: (entry) => (entry === ids.stranger ? undefined : lookups.label(entry)),
        }),
      ),
    ).toBe(true);
    expect(
      proposalTargetDeleted(
        proposalTarget(action, {
          ...lookups,
          deletedIds: [id(50)],
        }),
      ),
    ).toBe(true);
  });
});

test("shared task patches resolve every task and assignee after normalization", () => {
  const action = call("update_tasks", {
    recordIds: [ids.copy, ids.headline],
    changes: { assigneeActorId: ids.stranger, title: "Updated" },
  });
  expect(proposalDetailTasks(action)).toEqual([ids.copy, ids.headline]);
  const target = proposalTarget(action, lookups);
  expect(target).toMatchObject({
    type: "update_tasks",
    entries: [
      { task: { label: "Write copy" }, assignee: hidden, input: { changes: { title: "Updated" } } },
      { task: { label: "Headline" }, assignee: hidden },
    ],
  });
  expect(proposalTargetHidden(target)).toBe(true);
});

test("generic previews expand shared patches so every record has its exact change", () => {
  const target = proposalTarget(
    call("update_projects", {
      recordIds: [ids.launch, ids.secretProject],
      changes: { description: "Updated" },
    }),
    lookups,
  );
  expect(target).toMatchObject({
    type: "generic",
    fields: [
      { label: "Updates 1: Record", record: { label: "Launch" } },
      { label: "Updates 1: Description", text: "Updated" },
      { label: "Updates 2: Record", record: hidden },
      { label: "Updates 2: Description", text: "Updated" },
    ],
  });
  expect(proposalTargetHidden(target)).toBe(true);
});

describe("custom-row batches", () => {
  const rowId = id(60);
  const hiddenRowId = id(61);
  const rowLookups: ProposalLookups = {
    ...lookups,
    label: (entry) =>
      entry === rowId
        ? label(rowId, "table_row", "Renewal", { location: id(50) })
        : lookups.label(entry),
  };

  for (const tool of ["update_custom_rows", "delete_custom_rows"]) {
    test(`${tool} resolves every row under updates and blocks a later hidden row`, () => {
      const action = call(tool, {
        tableId: id(50),
        expectedSchemaVersion: 1,
        updates: [rowId, hiddenRowId].map((rowId): ProposalAction["input"] =>
          tool === "delete_custom_rows"
            ? { action: "delete", rowId, expectedVersion: 1 }
            : { action: "update", rowId, expectedVersion: 1, set: { [id(62)]: "Updated" } },
        ),
      });
      expect(proposalRecordIds(action)).toEqual([id(50), rowId, hiddenRowId]);
      const target = proposalTarget(action, rowLookups);
      expect(target).toMatchObject({
        type: "generic",
        fields: expect.arrayContaining([
          {
            label: "Table",
            kind: "record",
            recordKind: "record",
            record: expect.objectContaining({ label: "Deals" }),
          },
          {
            label: "Updates 1: Row",
            kind: "record",
            recordKind: "record",
            record: expect.objectContaining({ label: "Renewal" }),
          },
          { label: "Updates 2: Row", kind: "record", recordKind: "record", record: hidden },
        ]),
      });
      expect(proposalTargetHidden(target)).toBe(true);
      expect(
        proposalTargetLoading(
          proposalTarget(action, {
            ...rowLookups,
            label: (entry) => (entry === hiddenRowId ? undefined : rowLookups.label(entry)),
          }),
        ),
      ).toBe(true);
      expect(
        proposalTargetDeleted(proposalTarget(action, { ...rowLookups, deletedIds: [hiddenRowId] })),
      ).toBe(true);
    });
  }

  test("a shared row patch resolves its rows and linked records without exposing hidden labels", () => {
    const action = call("update_custom_rows", {
      tableId: id(50),
      expectedSchemaVersion: 1,
      patch: {
        rows: [rowId, hiddenRowId].map((rowId) => ({ rowId, expectedVersion: 1 })),
        set: { [id(62)]: [ids.launch, ids.secretProject] },
      },
    });
    expect(proposalRecordIds(action)).toEqual([
      id(50),
      rowId,
      hiddenRowId,
      ids.launch,
      ids.secretProject,
    ]);
    const target = proposalTarget(action, rowLookups);
    expect(target).toMatchObject({
      type: "generic",
      fields: expect.arrayContaining([
        expect.objectContaining({ record: expect.objectContaining({ label: "Renewal" }) }),
        expect.objectContaining({ record: expect.objectContaining({ label: "Launch" }) }),
        expect.objectContaining({ record: hidden }),
      ]),
    });
    expect(proposalTargetHidden(target)).toBe(true);
    expect(
      proposalTargetHidden(
        proposalTarget(action, {
          ...rowLookups,
          label: (entry) =>
            entry === hiddenRowId || entry === ids.secretProject
              ? label(entry, "table_row", "Available", { location: id(50) })
              : rowLookups.label(entry),
        }),
      ),
    ).toBe(false);
  });
});

describe("attachment batches", () => {
  test("single attachments resolve their destination and source without treating file IDs as records", () => {
    const upload = call("attach_files", {
      recordId: ids.copy,
      file: { type: "uploaded_file", fileId: id(80) },
    });
    expect(proposalRecordIds(upload)).toEqual([ids.copy]);
    const uploadedTarget = proposalTarget(upload, lookups);
    expect(uploadedTarget).toMatchObject({
      type: "attach_files",
      entries: [{ record: { label: "Write copy" }, source: null }],
    });
    expect(proposalTargetHidden(uploadedTarget)).toBe(false);

    const attachment = call("attach_files", {
      recordId: ids.copy,
      file: { type: "message_attachment", messageId: ids.secretTask, attachmentId: id(81) },
    });
    expect(proposalRecordIds(attachment)).toEqual([ids.copy, ids.secretTask]);
    const attachmentTarget = proposalTarget(attachment, lookups);
    expect(attachmentTarget).toMatchObject({
      type: "attach_files",
      entries: [{ record: { label: "Write copy" }, source: hidden }],
    });
    expect(proposalTargetHidden(attachmentTarget)).toBe(true);
  });

  test("uploaded file IDs are not records and every destination is checked", () => {
    const records = [
      { recordId: ids.copy, file: { type: "uploaded_file", fileId: id(80) } },
      { recordId: ids.secretTask, file: { type: "uploaded_file", fileId: id(81) } },
    ];
    const action = call("attach_files", { records });
    expect(proposalRecordIds(action)).toEqual([ids.copy, ids.secretTask]);
    const target = proposalTarget(action, lookups);
    expect(target).toMatchObject({
      type: "attach_files",
      entries: [
        { input: records[0], record: { label: "Write copy" }, source: null },
        { input: records[1], record: hidden, source: null },
      ],
    });
    expect(proposalTargetHidden(target)).toBe(true);
    expect(
      proposalTargetHidden(
        proposalTarget(call("attach_files", { records: [records[0]!] }), lookups),
      ),
    ).toBe(false);
  });

  test("a hidden source in a later attachment blocks the batch without exposing its locator", () => {
    const action = call("attach_files", {
      records: [
        {
          recordId: ids.copy,
          file: { type: "message_attachment", messageId: ids.question, attachmentId: id(80) },
        },
        {
          recordId: ids.copy,
          file: { type: "record_attachment", recordId: ids.secretTask, attachmentId: id(81) },
        },
      ],
    });
    expect(proposalRecordIds(action)).toEqual([ids.copy, ids.question, ids.secretTask]);
    const target = proposalTarget(action, lookups);
    expect(target).toMatchObject({
      type: "attach_files",
      entries: [{ source: { label: "Can we ship Friday?" } }, { source: hidden }],
    });
    expect(proposalTargetHidden(target)).toBe(true);
    expect(
      proposalTargetLoading(
        proposalTarget(action, {
          ...lookups,
          label: (entry) => (entry === ids.secretTask ? undefined : lookups.label(entry)),
        }),
      ),
    ).toBe(true);
    expect(
      proposalTargetDeleted(
        proposalTarget(action, {
          ...lookups,
          deletedIds: [ids.secretTask],
        }),
      ),
    ).toBe(true);
  });
});

describe("calls without a typed preview", () => {
  test("show the tool's title and every field, with record IDs named and linked by type", () => {
    const target = proposalTarget(
      call("update_record_links", {
        updates: [
          {
            linked: true,
            recordId: ids.headline,
            otherRecordId: ids.launch,
            relation: "related_to",
          },
        ],
      }),
      lookups,
    );
    expect(target).toEqual({
      type: "generic",
      title: "Update record links",
      fields: [
        { label: "Updates 1: Linked", kind: "text", text: "Yes", markdown: false },
        {
          label: "Updates 1: Record",
          kind: "record",
          recordKind: "record",
          record: {
            access: "visible",
            label: "Headline",
            link: {
              to: ".",
              search: expect.any(Function),
              resetScroll: false,
            },
          },
        },
        {
          label: "Updates 1: Other record",
          kind: "record",
          recordKind: "record",
          record: {
            access: "visible",
            label: "Launch",
            link: {
              to: "/tasks",
              search: { workspaceId: "org", projectId: ids.launch, taskId: undefined },
            },
          },
        },
        { label: "Updates 1: Relation", kind: "text", text: "related_to", markdown: false },
      ],
    });
    if (target.type !== "generic") throw new Error("Expected generic fields");
    const taskField = target.fields[1];
    if (taskField?.kind !== "record" || taskField.record.access !== "visible")
      throw new Error("Expected a readable task");
    const search = taskField.record.link?.search;
    // oxlint-disable-next-line deslop/no-runtime-typeof -- The router union needs narrowing before the test can resolve the overlay target.
    if (typeof search !== "function") throw new Error("Expected overlay search");
    expect(search({})).toMatchObject({ workspaceId: "org", record: ids.headline });
    expect(proposalTargetHidden(target)).toBe(false);
    expect(proposalTargetLoading(target)).toBe(false);
  });

  test("nested changes and typed references resolve too", () => {
    const update = proposalTarget(
      call("update_projects", {
        updates: [{ recordId: ids.launch, changes: { name: "Launch v2" } }],
      }),
      lookups,
    );
    expect(update).toMatchObject({
      fields: [
        { label: "Updates 1: Record", record: { access: "visible", label: "Launch" } },
        { label: "Updates 1: Name", kind: "text", text: "Launch v2" },
      ],
    });
    // A proposal stored before its tool was retired still shows its fields under the tool's name.
    const attach = proposalTarget(
      call("attach_message", {
        messageId: ids.question,
        target: { type: "company", id: ids.northwind },
      }),
      lookups,
    );
    expect(attach).toMatchObject({
      title: "attach_message",
      fields: [
        {
          label: "Message",
          record: { access: "visible", label: "Can we ship Friday?", link: { to: "/messages" } },
        },
        {
          label: "Target",
          record: { access: "visible", label: "Northwind", link: { to: "." } },
        },
      ],
    });
    if (attach.type !== "generic") throw new Error("Expected generic fields");
    const targetField = attach.fields.find((field) => field.label === "Target");
    if (targetField?.kind !== "record") throw new Error("Expected a target record");
    expectOverlayRecord(targetField.record, ids.northwind);
  });

  test("a record ID the viewer can't open is hidden and blocks approval", () => {
    const target = proposalTarget(
      call("update_record_links", {
        updates: [
          {
            linked: true,
            recordId: ids.copy,
            otherRecordId: ids.secretTask,
            relation: "blocks",
          },
        ],
      }),
      lookups,
    );
    expect(target).toMatchObject({
      fields: [
        { label: "Updates 1: Linked", text: "Yes" },
        { label: "Updates 1: Record", record: { access: "visible" } },
        { label: "Updates 1: Other record", record: hidden, recordKind: "record" },
        { label: "Updates 1: Relation", text: "blocks" },
      ],
    });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("approval waits while labels load", () => {
    const target = proposalTarget(
      call("update_record_links", {
        updates: [{ linked: true, recordId: ids.copy, otherRecordId: ids.launch }],
      }),
      { ...lookups, label: () => undefined },
    );
    expect(proposalTargetLoading(target)).toBe(true);
  });

  test("every record ID in the call is read once, at any depth", () => {
    expect(
      proposalRecordIds(
        call("update_tasks", {
          updates: [
            {
              recordId: ids.copy,
              changes: { title: "plain", projectId: ids.launch, parentTaskId: ids.copy },
            },
          ],
        }),
      ),
    ).toEqual([ids.copy, ids.launch]);
    expect(
      proposalRecordIds(
        call("move_messages", {
          messageIds: [ids.question, ids.otherQuestion],
          to: "thread",
          threadId: ids.question,
        }),
      ),
    ).toEqual([ids.question, ids.otherQuestion]);
    expect(
      proposalDetailTasks(
        call("update_record_links", {
          updates: [{ linked: true, recordId: ids.copy, otherRecordId: ids.launch }],
        }),
      ),
    ).toEqual([]);
  });
});

describe("deleted targets", () => {
  const deletion = call("delete_records", {
    recordType: "task",
    recordIds: [ids.copy, ids.secretTask, id(99)],
  });

  test("only a record the server lists as deleted reads as deleted; another missing one stays hidden", () => {
    const target = proposalTarget(deletion, { ...lookups, deletedIds: [id(99)] });
    if (target.type !== "delete_records") throw new Error("Expected a deletion");
    expect(target.records.map((record) => record.access)).toEqual(["visible", "hidden", "deleted"]);
    expect(proposalTargetDeleted(target)).toBe(true);
  });

  test("without the server's list, a missing record is one the owner cannot open", () => {
    const target = proposalTarget(deletion, lookups);
    expect(proposalTargetDeleted(target)).toBe(false);
    expect(proposalTargetHidden(target)).toBe(true);
  });
});
