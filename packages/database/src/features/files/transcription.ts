import {
  finishTranscription,
  startTranscription,
  transcriptionLeaseMs,
  type Transcription,
} from "@substrate/contracts/files/transcription";
import { realtimeKeys } from "@substrate/contracts/realtime";

import type { RepositoryContext } from "../../core/repository-context";
import { messagingSession } from "../../core/session/messaging";
import { storedFiles } from "../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { requireMessage } from "../messaging/access";
import { hintDiscussionChange } from "../messaging/discussions";
import { messagingMessages } from "../messaging/schema";
import { messageAttachments } from "./schema";
import { and, eq, exists, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";

type Target = { conversationId: string; messageId: string; attachmentId: string };

export function attachmentTranscriptions(context: RepositoryContext) {
  const identity = { userId: context.scope.userId!, organizationId: context.scope.organizationId };
  const target = (input: Target) =>
    and(
      eq(messageAttachments.id, input.attachmentId),
      eq(messageAttachments.messageId, input.messageId),
      eq(messageAttachments.conversationId, input.conversationId),
    );
  async function source(ctx: RepositoryContext, input: Target) {
    await messagingSession(ctx.db, identity);
    const { message, conversation } = await requireMessage(ctx.db, identity, input.messageId);
    if (message.deletedAt || message.conversationId !== input.conversationId)
      throw new AccessDeniedError();
    const [row] = await ctx.db
      .select({ file: storedFiles, transcription: messageAttachments.transcription })
      .from(messageAttachments)
      .innerJoin(storedFiles, eq(storedFiles.id, messageAttachments.fileId))
      .where(target(input));
    if (!row) throw new AccessDeniedError();
    if (!row.file.contentType.startsWith("audio/"))
      throw new ValidationError("Only audio attachments can be transcribed.");
    return { ...row, message, conversation };
  }
  async function hint(
    ctx: RepositoryContext,
    input: Target,
    conversation: Awaited<ReturnType<typeof source>>["conversation"],
    threadId: string | null,
  ) {
    ctx.effects.hint({
      audience: realtimeKeys.conversation(input.conversationId),
      domain: "messaging",
      scope: "edits",
      messageId: input.messageId,
      threadId,
    });
    await hintDiscussionChange(ctx, conversation);
  }
  const live = (ctx: RepositoryContext, input: Target) =>
    exists(
      ctx.db
        .select({ id: messagingMessages.id })
        .from(messagingMessages)
        .where(
          and(
            eq(messagingMessages.id, input.messageId),
            eq(messagingMessages.conversationId, input.conversationId),
            isNull(messagingMessages.deletedAt),
          ),
        ),
    );
  return {
    startTranscription(input: z.output<typeof startTranscription>) {
      return context.transaction(async (ctx) => {
        const current = await source(ctx, input);
        const transcription: Transcription = {
          id: input.requestId,
          provider: input.provider,
          status: "processing",
          requestedAt: new Date().toISOString(),
          text: null,
        };
        const [claimed] = await ctx.db
          .update(messageAttachments)
          .set({ transcription, transcriptionUserId: identity.userId })
          .where(
            and(
              target(input),
              live(ctx, input),
              or(
                isNull(messageAttachments.transcription),
                sql`${messageAttachments.transcription}->>'status' = 'failed'`,
                and(
                  sql`${messageAttachments.transcription}->>'status' = 'processing'`,
                  sql`(${messageAttachments.transcription}->>'requestedAt')::timestamptz < ${new Date(Date.now() - transcriptionLeaseMs).toISOString()}::timestamptz`,
                ),
              ),
            ),
          )
          .returning({ transcription: messageAttachments.transcription });
        if (!claimed) {
          const [winner] = await ctx.db
            .select({ transcription: messageAttachments.transcription })
            .from(messageAttachments)
            .where(target(input));
          if (!winner?.transcription) throw new AccessDeniedError();
          return { started: false, transcription: winner.transcription };
        }
        await hint(ctx, input, current.conversation, current.message.threadId);
        return { started: true, transcription };
      });
    },
    finishTranscription(input: z.output<typeof finishTranscription>) {
      return context.transaction(async (ctx) => {
        const current = await source(ctx, input);
        if (!current.transcription)
          throw new ConflictError("This transcription is no longer active.");
        const transcription: Transcription = {
          ...current.transcription,
          status: input.text === null ? "failed" : "completed",
          text: input.text,
        };
        const [saved] = await ctx.db
          .update(messageAttachments)
          .set({ transcription, transcriptionUserId: null })
          .where(
            and(
              target(input),
              live(ctx, input),
              eq(messageAttachments.transcriptionUserId, identity.userId),
              sql`${messageAttachments.transcription}->>'id' = ${input.requestId}`,
              sql`${messageAttachments.transcription}->>'status' = 'processing'`,
              sql`(${messageAttachments.transcription}->>'requestedAt')::timestamptz >= ${new Date(Date.now() - transcriptionLeaseMs).toISOString()}::timestamptz`,
            ),
          )
          .returning({ id: messageAttachments.id });
        if (!saved) throw new ConflictError("This transcription is no longer active.");
        await hint(ctx, input, current.conversation, current.message.threadId);
        return transcription;
      });
    },
  };
}
