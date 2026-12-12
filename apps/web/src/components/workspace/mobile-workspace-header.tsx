import { useMatches } from "@tanstack/react-router";

import type { ReactNode, Ref } from "react";

import { useWorkspaceSearch } from "@/components/context/search/workspace-search-request";
import { Button } from "@/components/ui/button";
import { Search } from "lucide-react";

/** Workspace controls stay in reach without adding a sixth phone tab. */
export function MobileWorkspaceHeader({
  activityRef,
  switcher,
  searchable,
}: {
  activityRef?: Ref<HTMLDivElement>;
  switcher: ReactNode;
  searchable: boolean;
}) {
  const search = useWorkspaceSearch();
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
      data-slot="mobile-workspace-header"
      className="flex shrink-0 items-center gap-2 border-b bg-surface px-3 py-1"
    >
      <div className="min-w-0 flex-1 [&>div]:max-w-full">{switcher}</div>
      <div ref={activityRef} className="shrink-0 empty:hidden" />
      {searchable && (
        <Button
          variant="ghost"
          size="selection"
          aria-label="Search workspace"
          onClick={() => search.openSearch("all")}
        >
          <Search aria-hidden="true" />
          Search
        </Button>
      )}
    </header>
  );
}
