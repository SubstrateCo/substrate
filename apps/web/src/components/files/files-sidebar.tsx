import type { ListLibrary } from "@substrate/contracts/files/library";

import { fileViews } from "./file-presentation";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageSidebarNav,
} from "@/components/layout/page-layout";
import { useMinWidth } from "@/hooks/media/use-media-query";

export function FilesSidebar({
  organizationId,
  view,
}: {
  organizationId: string;
  view: ListLibrary["view"];
}) {
  const desktop = useMinWidth("md");
  if (!desktop) return null;
  return (
    <PageSidebar aria-label="Files">
      <PageSidebarHeader title="Files" desktopOnly />
      <PageSidebarContent>
        <PageSidebarNav
          label="File views"
          items={fileViews.map(({ key, label, icon, search }) => ({
            key,
            label,
            icon,
            current: view === key,
            link: { to: "/files", search: { workspaceId: organizationId, ...search } },
          }))}
        />
      </PageSidebarContent>
    </PageSidebar>
  );
}
