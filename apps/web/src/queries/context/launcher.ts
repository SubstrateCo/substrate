import type { ContextSearchKind } from "@substrate/contracts/context/input";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useQueryClient } from "@tanstack/react-query";

import { useCallback, useSyncExternalStore } from "react";

import { conversationsQueryOptions } from "../messaging/options";
import { projectsQueryOptions } from "../tasks/options";
import type { Conversation } from "@/lib/messaging/conversations";
import { resourceState } from "@/lib/resource-state";

type LauncherConversation = Pick<
  Conversation,
  "id" | "name" | "kind" | "private" | "subject" | "joined"
>;

/** Suggestions from loaded lists, not a complete search of the workspace. */
export function launcherItems(
  conversations: readonly LauncherConversation[],
  projects: readonly { entityId: string; name: string }[],
  kind: ContextSearchKind,
) {
  const work = kind === "all" || kind === "project" || kind === "task";
  const messages = kind === "all" || kind === "message";
  return [
    ...(messages
      ? conversations
          .filter((item) => item.joined)
          .slice(0, 10)
          .map((item) => ({
            id: item.id,
            kind: "conversation" as const,
            title: conversationName(item),
            conversationId: item.id,
            conversationKind: item.kind,
            private: item.private,
          }))
      : []),
    ...(work
      ? projects.slice(0, 10).map((item) => ({
          id: item.entityId,
          kind: "project" as const,
          title: item.name,
        }))
      : []),
  ];
}

/** Observe the existing cache without starting reads just because the launcher opened. */
export function useSearchLauncher(organizationId: string, kind: ContextSearchKind) {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  const subscribe = useCallback((notify: () => void) => cache.subscribe(notify), [cache]);
  const conversations = useSyncExternalStore(subscribe, () =>
    client.getQueryState(conversationsQueryOptions(organizationId).queryKey),
  );
  const projects = useSyncExternalStore(subscribe, () =>
    client.getQueryState(projectsQueryOptions(organizationId).queryKey),
  );
  return launcherItems(
    conversations && !conversations.isInvalidated ? (resourceState(conversations).data ?? []) : [],
    projects && !projects.isInvalidated ? (resourceState(projects).data ?? []) : [],
    kind,
  );
}
