import type { AuthorizedAccess, RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { recordSource, type ReadMessage } from "../context/source";
import { bindSourceThread } from "../messaging/discussion-target";
import type { CreateTaskInput } from "./contracts";
import { createTaskInProject } from "./repository";

/** The project and source were authorized in this task creation transaction. */
export async function createTaskFromReadMessage(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  project: AuthorizedAccess<"edit">,
  input: CreateTaskInput,
  source: ReadMessage,
  useSourceThreadAsDiscussion?: boolean,
) {
  const task = await createTaskInProject(ctx, project, input);
  await recordSource(
    ctx,
    { messageId: source.message.id, conversationId: source.conversation.id },
    { entityId: task.entityId, entityType: "task", accessEntityId: task.projectEntityId },
    source,
  );
  if (useSourceThreadAsDiscussion)
    await bindSourceThread(ctx, identity, task.entityId, source.message.id, source);
  return { ...task, sourceThreadDiscussion: !!useSourceThreadAsDiscussion };
}
