import type { Message } from "@/api/messaging/requests";
import { actorIdentity } from "@/lib/actors/identity";

export function messageAuthorName(message: { authorName?: string | null }) {
  return message.authorName || "Unknown member";
}

export function messageAuthor(
  message: Partial<
    Pick<Message, "authorType" | "authorImage" | "authorAvatar" | "authorProvider">
  > & {
    authorName?: string | null;
  },
) {
  return actorIdentity({
    type: message.authorType,
    name: messageAuthorName(message),
    image: message.authorImage,
    avatar: message.authorAvatar,
    provider: message.authorProvider,
  });
}
