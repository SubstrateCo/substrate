import type { ListLibrary } from "@substrate/contracts/files/library";

import { fileViews } from "./file-views";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  SidebarNav,
} from "@/components/layout/page-layout";

export function FilesSidebar({
  organizationId,
  view,
}: {
  organizationId: string;
  view: ListLibrary["view"];
}) {
  return (
    <PageSidebar aria-label="Files">
      <PageSidebarHeader title="Files" className="max-md:hidden" />
      <PageSidebarContent>
        <SidebarNav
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
