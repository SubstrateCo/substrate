import { routeFromSegments } from "./apps";
import { appHref, asHref, conversationHref, recordHref, threadHref } from "./routes";
import type { MessagingConversationTarget } from "@/features/messaging/types";
import type { RecordTarget } from "@/lib/navigation";
import { router, useSegments } from "expo-router";

/**
 * Pushes conversations, threads and records as real routes, so each gets the native drill-in and
 * swipe-back. A record pushes onto the tab that opened it; outside a tab, onto Chat.
 */
export function useWorkspaceNavigation() {
  const segments = useSegments();
  const route = routeFromSegments(segments) ?? "messages";
  return {
    route,
    openRecord: (target: RecordTarget) => router.push(asHref(recordHref(route, target))),
    openConversation: (conversationId: string, messageId?: string) =>
      router.push(asHref(conversationHref(conversationId, messageId))),
    openThread: (conversationId: string, threadId: string) =>
      router.push(asHref(threadHref(conversationId, threadId))),
    /** A conversation, or one of its threads. */
    openTarget: ({ conversationId, threadId }: MessagingConversationTarget) =>
      router.push(
        asHref(threadId ? threadHref(conversationId, threadId) : conversationHref(conversationId)),
      ),
    /** Back within the tab, or to `fallback` when the screen opened from a link. */
    back: (fallback = appHref(route)) => {
      if (router.canGoBack()) router.back();
      else router.replace(asHref(fallback));
    },
  };
}
