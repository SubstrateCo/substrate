import { useMatches } from "@tanstack/react-router";

import type { Ref } from "react";

import { useWorkspaceSearch } from "@/components/context/search/workspace-search-request";
import { Button } from "@/components/ui/button";
import { Search } from "lucide-react";

export function MobileWorkspaceSearch() {
  const search = useWorkspaceSearch();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Search workspace"
      onClick={() => search.openSearch("all")}
    >
      <Search aria-hidden="true" />
    </Button>
  );
}

export function MobileWorkspaceHeader({ activityRef }: { activityRef?: Ref<HTMLElement> }) {
  // The URL can change while the previous app is still visible. Follow the rendered pane.
  const focused = useMatches({
    select: (matches) => {
      const match = matches.at(-1);
      if (!match) return false;
      const search = match.search;
      if (match.pathname === "/messages" && "conversationId" in search && search.conversationId)
        return true;
      if (match.pathname === "/agents") {
        if ("agentId" in search && search.agentId) return true;
        if ("section" in search && search.section) return true;
        if ("attentionId" in search && search.attentionId) return true;
      }
      return !!(("record" in search && search.record) || ("taskId" in search && search.taskId));
    },
  });
  if (focused) return null;
  return (
    <header
      ref={activityRef}
      data-slot="mobile-workspace-header"
      className="flex h-12 shrink-0 items-center justify-center border-b bg-surface empty:hidden"
    />
  );
}
