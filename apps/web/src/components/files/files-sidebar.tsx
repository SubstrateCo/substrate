import type { ListLibrary } from "@substrate/contracts/files/library";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { fileViews } from "./file-presentation";
import { FileShortcuts } from "./file-shortcuts";
import { FilesFolderTree } from "./files-folder-tree";
import { StorageUsageIndicator } from "./storage-usage";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageSidebarNav,
} from "@/components/layout/page-layout";
import { useMinWidth } from "@/hooks/media/use-media-query";
import {
  cachedLibraryRecord,
  fileRecordOptions,
  fileStorageOptions,
} from "@/queries/files/library";

export function FilesSidebar({
  organizationId,
  view,
  folderId,
}: {
  organizationId: string;
  view: ListLibrary["view"];
  folderId?: string;
}) {
  const desktop = useMinWidth("md");
  if (!desktop) return null;
  return <DesktopFilesSidebar organizationId={organizationId} view={view} folderId={folderId} />;
}

function DesktopFilesSidebar({
  organizationId,
  view,
  folderId,
}: {
  organizationId: string;
  view: ListLibrary["view"];
  folderId?: string;
}) {
  const client = useQueryClient();
  const folder = useQuery({
    ...fileRecordOptions(organizationId, folderId),
    placeholderData: () => cachedLibraryRecord(client, organizationId, folderId),
  }).data;
  const storage = useQuery(fileStorageOptions(organizationId)).data;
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
            current: view === key && !folderId,
            link: { to: "/files", search: { workspaceId: organizationId, ...search } },
          }))}
        />
        <FilesFolderTree
          key={organizationId}
          organizationId={organizationId}
          view={view}
          folder={folder}
        />
        <FileShortcuts />
      </PageSidebarContent>
      {storage && (
        <div className="shrink-0 border-t px-3 py-3">
          <p className="mb-2 text-xs text-muted-foreground">Workspace storage</p>
          <StorageUsageIndicator usage={storage} className="w-full" />
        </div>
      )}
    </PageSidebar>
  );
}
