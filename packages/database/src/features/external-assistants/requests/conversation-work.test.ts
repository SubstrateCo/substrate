import type { ApprovalPendingResult } from "@substrate/contracts/external-assistants";

import { ValidationError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { createRepositories } from "../../../repositories";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { executeExternalTool, type ExternalToolArguments } from "../execution/execution";
import { asAssistant, assistantDm, externalAssistant, inboxOf } from "../inbox/test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();
const owner = () => ({ userId: "alice", organizationId: f.orgA });

/** The owner's conversation work, read as the server reads it. */
async function conversationWork(conversationId: string) {
  const repositories = await createRepositories(f.db).forSession(owner());
  return repositories.agentWork.conversationWork(conversationId);
}

/** Alice's assistant, its DM, and the item of her message asking it to clean up a task. */
async function workingOnItem() {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  const asked = await f.messaging("alice").sendMessage(dm.id, "Clean up the FAQ task");
  const [item] = await inboxOf(f, assistant.id);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "FAQ" });
  const execute = async (input: ExternalToolArguments, itemId?: string) =>
    // SAFETY: delete_records waits for the owner, so the call returns the pending result.
    (
      await executeExternalTool(
        f.db,
        assistant.identity,
        {
          name: "delete_records",
          input: { requestId: crypto.randomUUID(), ...input },
          itemId,
        },
        { serverUrl: "https://api.example.test" },
      )
    ).result as ApprovalPendingResult;
  const deletion = { recordType: "task", recordIds: [task.entityId] };
  return { assistant, dm, asked, item: item!, execute, deletion, alice, project, task };
}

test("the owner's conversation work lists the assistant's question under its reply", async () => {
  const x = await workingOnItem();
  const asked = await asAssistant(f, x.assistant).reply({
    itemId: x.item.id,
    body: "One question first.",
    ask: { question: "Archive the follow-ups too?" },
  });
  const work = await conversationWork(x.dm.id);
  expect(work.assistantRequests).toEqual([
    expect.objectContaining({
      id: asked.questionId,
      place: expect.objectContaining({ access: "visible", anchorMessageId: asked.messageId }),
    }),
  ]);
});

test("a call that names its item waits in that item's thread, under the owner's message", async () => {
  const x = await workingOnItem();
  const pending = await x.execute(x.deletion, x.item.id);
  const [view] = (await conversationWork(x.dm.id)).assistantRequests ?? [];
  expect(view).toMatchObject({
    id: pending.requestId,
    kind: "proposal",
    place: {
      access: "visible",
      conversationId: x.dm.id,
      threadId: x.asked.id,
      anchorMessageId: x.asked.id,
    },
  });
  // Without the item, the request has no thread: Needs you lists it with no conversation.
  const unplaced = await x.execute(x.deletion);
  const work = await (await createRepositories(f.db).forSession(owner())).agentWork.listNeedsYou();
  expect(
    work.assistantRequests?.find((request) => request.id === unplaced.requestId),
  ).toMatchObject({ place: { access: "none" } });
  // An item of another assistant anchors nothing.
  const other = await workingOnItem();
  expect(await rejection(x.execute(x.deletion, other.item.id))).toBeInstanceOf(ValidationError);
});

test("a proposal names the records deleted after it was proposed, and only those", async () => {
  const x = await workingOnItem();
  const kept = await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "Kept" });
  const pending = await x.execute(
    { recordType: "task", recordIds: [x.task.entityId, kept.entityId] },
    x.item.id,
  );
  const proposal = async () =>
    (await conversationWork(x.dm.id)).assistantRequests?.find(
      (request) => request.id === pending.requestId,
    )?.proposal;
  expect(await proposal()).toMatchObject({ deletedRecordIds: [] });
  await x.alice.tasks.delete(x.task.entityId, x.project.entityId);
  // The owner could open the task when it was proposed: the card says it was deleted.
  expect(await proposal()).toMatchObject({ deletedRecordIds: [x.task.entityId] });
});

test("the conversation work reads assistant requests in one statement, only for an owner with an assistant", async () => {
  await f.verifyEmails();
  const statements = async (conversationId: string) => {
    const recorded = recordQueries();
    const repositories = await createRepositories(recorded.db).forSession(owner());
    recorded.queries.length = 0;
    const measured = await measureDatabaseWork(() =>
      repositories.agentWork.conversationWork(conversationId),
    );
    return {
      statements: measured.statements,
      reads: recorded.queries.filter((query) => query.includes('from "external_requests"')).length,
    };
  };
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "plan" });
  const without = await statements(channel.id);
  expect(without).toEqual({ statements: 4, reads: 0 });
  await externalAssistant(f);
  expect(await statements(channel.id)).toEqual({ statements: 5, reads: 1 });
});
