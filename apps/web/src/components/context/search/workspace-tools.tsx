import { useLocation } from "@tanstack/react-router";

import { WorkspaceSearch } from "./workspace-search";
import { useWorkspaceSearch } from "./workspace-search-request";
import { WorkspaceTools as WorkspaceToolsView } from "@/components/context/search/workspace-tools-view";
import { DesktopTitleBarContent } from "@/components/desktop/desktop-title-bar-content";

export function WorkspaceTools({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const locationKey = useLocation({
    select: (location) => `${location.pathname}#${location.state.__TSR_index}`,
  });
  const { request } = useWorkspaceSearch();
  return (
    <DesktopTitleBarContent>
      <WorkspaceToolsView
        locationKey={locationKey}
        openRequest={request?.id}
        renderSearch={(query, onClose) => (
          <WorkspaceSearch
            key={request?.id ?? 0}
            organizationId={organizationId}
            userId={userId}
            initialKind={request?.kind}
            query={query}
            onClose={onClose}
          />
        )}
      />
    </DesktopTitleBarContent>
  );
}
