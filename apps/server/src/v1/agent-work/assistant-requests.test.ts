import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";
import { createRepositories } from "@substrate/database";

import {
  asAssistant,
  assistantDm,
  externalAssistant,
  inboxOf,
} from "../../../../../packages/database/src/features/external-assistants/inbox/test-support";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import type { WorkspaceScope } from "../../shared/scope/types";
import { changesWorkspace } from "../../shared/workspace-changes";
import { scopeFixture } from "../../test-support";
import { createWorkService } from "./work-service";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("the owner's conversation work shows an assistant's question once the assistant exists", async () => {
  await f.verifyEmails();
  // The server's repositories, with its 30-second workspace cache.
  const repositories = createRepositories(f.db, { workspaceCacheMs: 30_000 });
  const owner = { userId: "alice", organizationId: f.orgA };
  const work = createWorkService({ publish: async (committed) => committed.result });
  const conversationWork = async (conversationId: string) => {
    const scope: WorkspaceScope = {
      ...scopeFixture(),
      ...owner,
      repositories: await repositories.forSession(owner),
    };
    const result = await work.conversationWork(scope, conversationId);
    if (!result.success) throw new Error(result.error.message);
    return result.data;
  };
  // The owner's workspace is read, and cached, before the assistant exists.
  await repositories.forSession(owner);
  const assistant = await externalAssistant(f);
  // Creating an assistant sends its owner this hint, which the server's publisher reads.
  const created: RealtimeHint = { audience: realtimeKeys.user("alice"), domain: "agents" };
  changesWorkspace([created], repositories.forgetWorkspaces);

  const dm = await assistantDm(f, assistant);
  await f.messaging("alice").sendMessage(dm.id, "Clean up the FAQ task");
  const [item] = await inboxOf(f, assistant.id);
  const asked = await asAssistant(f, assistant).reply({
    itemId: item!.id,
    body: "One question first.",
    ask: { question: "Archive the follow-ups too?" },
  });
  expect((await conversationWork(dm.id)).assistantRequests).toEqual([
    expect.objectContaining({
      id: asked.questionId,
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
