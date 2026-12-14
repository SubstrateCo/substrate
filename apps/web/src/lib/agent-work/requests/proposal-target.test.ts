import type { ProposalAction } from "@substrate/contracts/agent-work";
import type { RecordLabel, RecordLabelType } from "@substrate/contracts/context/input";

import {
  proposalDetailTask,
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
  renewal: id(41),
  ada: id(42),
  intro: id(43),
  stage: id(50),
  secretStage: id(51),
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
    label(ids.renewal, "deal", "Northwind renewal"),
    label(ids.ada, "contact", "Ada Park"),
    label(ids.intro, "contact_interaction", "Ada Park: Intro call"),
    label(ids.stage, "pipeline_stage", "Proposal"),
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
  test("name the project, parent task, source message and assignee", () => {
    const target = proposalTarget(
      call("create_task", {
        projectId: ids.launch,
        title: "Subhead",
        parentTaskId: ids.copy,
        sourceMessageId: ids.question,
        assigneeActorId: ids.dana,
      }),
      lookups,
    );
    expect(target).toMatchObject({
      type: "create_task",
      input: { title: "Subhead" },
      project: { access: "visible", label: "Launch" },
      parentTask: {
        access: "visible",
        label: "Write copy",
      },
      sourceMessage: { access: "visible", label: "Can we ship Friday?" },
      assignee: { access: "visible", label: "Dana" },
    });
    if (target.type !== "create_task") throw new Error("Expected a create-task preview");
    expectOverlayRecord(target.parentTask, ids.copy);
  });

  test("a project the viewer can't open hides its parent task", () => {
    const target = proposalTarget(
      call("create_task", { projectId: ids.secretProject, title: "X", parentTaskId: ids.copy }),
      lookups,
    );
    expect(target).toMatchObject({ project: hidden, parentTask: hidden, sourceMessage: null });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("a source message the viewer can't open is hidden", () => {
    const target = proposalTarget(
      call("create_task", { projectId: ids.launch, title: "X", sourceMessageId: id(99) }),
      lookups,
    );
    expect(target).toMatchObject({ sourceMessage: hidden });
  });

  test("records that are still loading say so, and approval waits", () => {
    const target = proposalTarget(
      call("create_task", { projectId: ids.launch, title: "X", parentTaskId: ids.copy }),
      { ...lookups, label: () => undefined },
    );
    expect(target).toMatchObject({ project: loading, parentTask: loading });
    expect(proposalTargetLoading(target)).toBe(true);
  });
});

describe("update-task calls", () => {
  test("find the exact task, its project and parent", () => {
    const action = call("update_task", { taskId: ids.headline, changes: { status: "completed" } });
    expect(proposalDetailTask(action)).toBe(ids.headline);
    expect(proposalTarget(action, lookups)).toMatchObject({
      type: "update_task",
      input: { changes: { status: "completed" } },
      task: { access: "visible", label: "Headline" },
      project: { access: "visible", label: "Launch" },
      parentTask: { access: "visible", label: "Write copy" },
      assignee: null,
      destination: null,
    });
  });

  test("a move names the destination project, and a hidden one blocks approval", () => {
    const move = proposalTarget(
      call("update_task", {
        taskId: ids.headline,
        changes: { projectId: ids.launch, parentTaskId: null },
      }),
      lookups,
    );
    expect(move).toMatchObject({
      task: { label: "Headline" },
      destination: { access: "visible", label: "Launch" },
    });
    expect(proposalTargetHidden(move)).toBe(false);
    const secret = proposalTarget(
      call("update_task", { taskId: ids.headline, changes: { projectId: ids.secretProject } }),
      lookups,
    );
    expect(secret).toMatchObject({ destination: hidden });
    expect(proposalTargetHidden(secret)).toBe(true);
  });

  test("an unreadable parent is hidden, not named", () => {
    const target = proposalTarget(
      call("update_task", { taskId: ids.orphan, changes: { title: "New" } }),
      lookups,
    );
    expect(target).toMatchObject({ task: { label: "Orphan" }, parentTask: hidden });
  });

  test("the project loads after the task's label, and approval waits", () => {
    const action = call("update_task", { taskId: ids.copy, changes: { title: "New" } });
    const target = proposalTarget(action, { ...lookups, project: () => undefined });
    expect(target).toMatchObject({ task: { label: "Write copy" }, project: loading });
    expect(proposalTargetLoading(target)).toBe(true);
    expect(proposalTargetLoading(proposalTarget(action, lookups))).toBe(false);
  });

  test("approval is blocked while any named record is hidden from the owner", () => {
    const changes = { title: "New" };
    const visible = proposalTarget(call("update_task", { taskId: ids.copy, changes }), lookups);
    const secret = proposalTarget(
      call("update_task", { taskId: ids.secretTask, changes }),
      lookups,
    );
    expect(proposalTargetHidden(visible)).toBe(false);
    expect(secret).toMatchObject({ task: hidden, project: hidden });
    expect(proposalTargetHidden(secret)).toBe(true);
  });
});

describe("delete-records calls", () => {
  test("a batch names and links every task", () => {
    const input = { recordType: "task", recordIds: [ids.headline, ids.copy] };
    const action = call("delete_records", input);
    expect(proposalDetailTask(action)).toBeUndefined();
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

  test("projects and interactions use their declared types", () => {
    const project = proposalTarget(
      call("delete_records", { recordType: "project", recordIds: [ids.launch] }),
      lookups,
    );
    expect(project).toMatchObject({
      input: { recordType: "project" },
      records: [{ access: "visible", label: "Launch" }],
    });
    const interaction = proposalTarget(
      call("delete_records", { recordType: "contact_interaction", recordIds: [ids.intro] }),
      lookups,
    );
    expect(interaction).toMatchObject({
      input: { recordType: "contact_interaction" },
      records: [{ access: "visible", label: "Ada Park: Intro call", link: { to: "." } }],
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
      call("archive_record", { recordId: ids.launch, archived: true }),
      lookups,
    );
    expect(project).toMatchObject({
      type: "archive_record",
      input: { archived: true },
      kind: "project",
      record: { access: "visible", label: "Launch", link: { to: "/tasks" } },
    });
    expect(proposalTargetHidden(project)).toBe(false);
    const deal = proposalTarget(
      call("archive_record", { recordId: ids.renewal, archived: true }),
      lookups,
    );
    const contact = proposalTarget(
      call("archive_record", { recordId: ids.ada, archived: false }),
      lookups,
    );
    expect(deal).toMatchObject({
      kind: "record",
      record: { access: "visible", label: "Northwind renewal", link: { to: "." } },
    });
    expect(contact).toMatchObject({
      input: { archived: false },
      record: { access: "visible", label: "Ada Park", link: { to: "." } },
    });
  });

  test("a record of a type the tool cannot archive is hidden", () => {
    const target = proposalTarget(
      call("archive_record", { recordId: ids.intro, archived: true }),
      lookups,
    );
    expect(target).toMatchObject({ type: "archive_record", kind: "interaction", record: hidden });
    expect(proposalTargetHidden(target)).toBe(true);
  });
});

describe("share-record calls", () => {
  test("sharing and removing access name the record and the person", () => {
    const share = proposalTarget(
      call("share_record", { recordId: ids.launch, actorId: ids.dana, level: "edit" }),
      lookups,
    );
    const revoke = proposalTarget(
      call("share_record", { recordId: ids.renewal, actorId: ids.lee, level: null }),
      lookups,
    );
    expect(share).toMatchObject({
      type: "share_record",
      input: { level: "edit" },
      record: { access: "visible", label: "Launch" },
      person: { access: "visible", label: "Dana" },
    });
    expect(revoke).toMatchObject({
      input: { level: null },
      record: { access: "visible", label: "Northwind renewal" },
      person: { access: "visible", label: "Lee" },
    });
  });

  test("a person the viewer can't see is hidden and blocks approval", () => {
    const target = proposalTarget(
      call("share_record", { recordId: ids.launch, actorId: ids.stranger, level: "view" }),
      lookups,
    );
    expect(target).toMatchObject({ person: hidden });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("a record of a type the tool cannot share is hidden", () => {
    const target = proposalTarget(
      call("share_record", { recordId: ids.ada, actorId: ids.lee, level: "view" }),
      lookups,
    );
    expect(target).toMatchObject({ type: "share_record", record: hidden });
    expect(proposalTargetHidden(target)).toBe(true);
  });
});

describe("CRM ownership calls", () => {
  test("name the deal and the person", () => {
    const assign = proposalTarget(
      call("assign_crm_owner", {
        entityId: ids.renewal,
        ownerActorEntityId: ids.lee,
        expectedOwnerActorEntityId: ids.dana,
        accessDecision: "keep_restricted",
      }),
      lookups,
    );
    expect(assign).toMatchObject({
      type: "assign_crm_owner",
      record: { access: "visible", label: "Northwind renewal" },
      person: { access: "visible", label: "Lee" },
    });
  });
});

describe("calls without a typed preview", () => {
  test("show the tool's title and every field, with record IDs named and linked by type", () => {
    const target = proposalTarget(
      call("link_records", {
        recordId: ids.headline,
        otherRecordId: ids.launch,
        relation: "related_to",
      }),
      lookups,
    );
    expect(target).toEqual({
      type: "generic",
      title: "Link records",
      fields: [
        {
          label: "Record",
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
          label: "Other record",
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
        { label: "Relation", kind: "text", text: "related_to", markdown: false },
      ],
    });
    if (target.type !== "generic") throw new Error("Expected generic fields");
    const taskField = target.fields[0];
    if (taskField.kind !== "record" || taskField.record.access !== "visible")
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
      call("update_project", { projectId: ids.launch, changes: { name: "Launch v2" } }),
      lookups,
    );
    expect(update).toMatchObject({
      fields: [
        { label: "Project", record: { access: "visible", label: "Launch" } },
        { label: "Name", kind: "text", text: "Launch v2" },
      ],
    });
    // A proposal stored before its tool was retired still shows its fields under the tool's name.
    const attach = proposalTarget(
      call("attach_message", {
        messageId: ids.question,
        target: { type: "deal", id: ids.renewal },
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
          record: { access: "visible", label: "Northwind renewal", link: { to: "." } },
        },
      ],
    });
    if (attach.type !== "generic") throw new Error("Expected generic fields");
    const targetField = attach.fields.find((field) => field.label === "Target");
    if (targetField?.kind !== "record") throw new Error("Expected a target record");
    expectOverlayRecord(targetField.record, ids.renewal);
  });

  test("a record with no page is named without a link", () => {
    const target = proposalTarget(
      call("update_crm_deal", {
        entityId: ids.renewal,
        expectedVersion: 2,
        stageId: ids.stage,
        outcome: "open",
      }),
      lookups,
    );
    expect(target.type === "generic" ? target.fields : []).toContainEqual({
      label: "Stage",
      kind: "record",
      recordKind: "record",
      record: { access: "visible", label: "Proposal", link: undefined },
    });
    expect(proposalTargetHidden(target)).toBe(false);
  });

  test("a record ID the viewer can't open is hidden and blocks approval", () => {
    const target = proposalTarget(
      call("link_records", {
        recordId: ids.copy,
        otherRecordId: ids.secretTask,
        relation: "blocks",
      }),
      lookups,
    );
    expect(target).toMatchObject({
      fields: [
        { label: "Record", record: { access: "visible" } },
        { label: "Other record", record: hidden, recordKind: "record" },
        { label: "Relation", text: "blocks" },
      ],
    });
    expect(proposalTargetHidden(target)).toBe(true);
  });

  test("approval waits while labels load", () => {
    const target = proposalTarget(
      call("link_records", { recordId: ids.copy, otherRecordId: ids.launch }),
      { ...lookups, label: () => undefined },
    );
    expect(proposalTargetLoading(target)).toBe(true);
  });

  test("every record ID in the call is read once, at any depth", () => {
    expect(
      proposalRecordIds(
        call("update_task", {
          taskId: ids.copy,
          changes: { title: "plain", projectId: ids.launch, parentTaskId: ids.copy },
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
    expect(proposalDetailTask(call("link_records", { recordId: ids.copy }))).toBeUndefined();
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
