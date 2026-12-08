import { createRepositories } from "@substrate/database";

import {
  asAssistant,
  assistantDm,
  externalAssistant,
  inboxOf,
} from "../../../../../packages/database/src/features/external-assistants/inbox/test-support";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import type { WorkspaceScope } from "../../shared/scope/types";
import { scopeFixture } from "../../test-support";
import { createAgentWorkService } from "./service";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("the owner's conversation requests show an assistant's question, with a workspace cached before it existed", async () => {
  await f.verifyEmails();
  // The server's repositories, with its 30-second workspace cache.
  const repositories = createRepositories(f.db, { workspaceCacheMs: 30_000 });
  const owner = { userId: "alice", organizationId: f.orgA };
  const service = createAgentWorkService({ publish: async (committed) => committed.result });
  const conversationRequests = async (conversationId: string) => {
    const scope: WorkspaceScope = {
      ...scopeFixture(),
      ...owner,
      repositories: await repositories.forSession(owner),
    };
    const result = await service.listConversationRequests(scope, {
      organizationId: owner.organizationId,
      conversationId,
    });
    if (!result.success) throw new Error(result.error.message);
    return result.data;
  };
  // The owner's workspace is read, and cached, before the assistant exists: agents' and
  // assistants' requests are one list, so nothing about the workspace decides whether it shows.
  await repositories.forSession(owner);
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  await f.messaging("alice").sendMessage(dm.id, "Clean up the FAQ task");
  const [item] = await inboxOf(f, assistant.id);
  const asked = await asAssistant(f, assistant).reply({
    itemId: item!.id,
    body: "One question first.",
    ask: { question: "Archive the follow-ups too?" },
  });
  expect(await conversationRequests(dm.id)).toEqual([
    expect.objectContaining({
      id: asked.questionId,
      userAgentId: assistant.id,
      turnId: null,
      kind: "question",
      status: "pending",
      place: expect.objectContaining({
        access: "visible",
        conversationId: dm.id,
        threadId: asked.threadId,
        anchorMessageId: asked.messageId,
      }),
    }),
  ]);
});
