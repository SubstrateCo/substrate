import { mutationOptions, type QueryClient } from "@tanstack/react-query";

import { getSession } from "@/api/auth/session";
import { uploadAttachment } from "@/api/files/attachments";
import { sendMessage } from "@/api/messaging/requests";
import { shareDrafts } from "@/lib/sharing/browser-store";
import type { ShareTarget } from "@/lib/sharing/store";
import { queryKeys } from "@/queries/keys";
import { invalidateSentMessage, updateSentMessageHistory } from "@/queries/messaging/mutations";

type Dependencies = {
  drafts: Pick<typeof shareDrafts, "deliver">;
  session: () => Promise<{
    user: { id: string };
    session: { activeOrganizationId?: string | null };
  } | null>;
  send: (
    input: ShareTarget & {
      requestId: string;
      expectedUserId: string;
      attachmentFileIds?: string[];
    },
  ) => Promise<{ id: string }>;
};

export function shareMessageMutationOptions(
  client: QueryClient,
  userId: string,
  draftId: string,
  {
    drafts = shareDrafts,
    session = () => getSession(undefined, true),
    send = (data) => sendMessage({ data, signal: AbortSignal.timeout(30_000) }),
  }: Partial<Dependencies> = {},
) {
  return mutationOptions({
    mutationFn: (target: ShareTarget) =>
      drafts.deliver(
        draftId,
        userId,
        target,
        async (input) => {
          // A different tab may have changed the session since this intake screen loaded.
          const current = await session();
          if (current?.user.id !== userId)
            throw new Error("Your account changed. Reload this page before continuing.");
          if (current.session.activeOrganizationId !== input.organizationId)
            throw new Error(
              "Your workspace changed. Reload this page to restore the selected workspace.",
            );
          return send({ ...input, expectedUserId: userId });
        },
        (file) =>
          uploadAttachment(file, AbortSignal.timeout(120_000), () => {}, {
            userId,
            organizationId: target.organizationId,
          }),
      ),
    retry: false,
    onSuccess: async (receipt, target) => {
      await client.invalidateQueries({ queryKey: queryKeys.recentShareChannels(userId) });
      await updateSentMessageHistory(client, receipt, { id: receipt.id });
      await invalidateSentMessage(
        client,
        receipt.organizationId,
        receipt.conversationId,
        target.body,
        undefined,
        receipt.id,
      );
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: queryKeys.incomingShare(userId, draftId) }),
  });
}
