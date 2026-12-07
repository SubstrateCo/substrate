import { WorkspaceSearch } from "@/components/search/workspace-search";
import type { SearchDestination } from "@/features/search/workspace-search";
import { isWorkspaceRoute } from "@/features/workspace/apps";
import { useWorkspace } from "@/features/workspace/context";
import { asHref, conversationHref, recordHref } from "@/features/workspace/routes";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";

/**
 * Workspace search, presented over the current tab. `from` is the tab that opened it: a record
 * pushes onto that tab, so Back returns there; a conversation opens in Chat.
 */
export default function SearchRoute() {
  const workspace = useWorkspace();
  const from = firstParam(useLocalSearchParams<{ from?: string }>().from);
  const route = isWorkspaceRoute(from) ? from : "messages";
  const open = (destination: SearchDestination) => {
    const href =
      destination.kind === "conversation"
        ? conversationHref(destination.conversationId, destination.messageId)
        : recordHref(route, destination.target);
    // Navigating to a route under the tabs closes this modal on the way.
    router.navigate(asHref(href));
  };
  return (
    <WorkspaceSearch
      workspace={workspace}
      onOpen={open}
      onClose={() => (router.canGoBack() ? router.back() : router.replace("/messages"))}
    />
  );
}
