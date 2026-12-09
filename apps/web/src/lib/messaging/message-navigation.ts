import type { MessageTarget } from "@/api/context/links";

/** Notifications locate a message; explicit thread actions can also start an empty thread. */
export function messageThreadId(
  messageId: string | undefined,
  view: "auto" | undefined,
  target:
    | {
        message: Pick<MessageTarget["message"], "threadId">;
        root: Pick<MessageTarget["root"], "replyCount">;
      }
    | undefined,
) {
  if (view === "auto" && !target?.message.threadId && !target?.root.replyCount) return undefined;
  return messageId;
}
