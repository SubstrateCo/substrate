import { listLibrary } from "@substrate/contracts/files/library";

import { createFileRoute, Outlet, useSearch } from "@tanstack/react-router";

import { FilesSidebar } from "@/components/files/files-sidebar";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/files")({
  validateSearch: z.object({
    view: listLibrary.shape.view.unwrap().optional(),
  }),
  component: FilesLayout,
});

function FilesLayout() {
  const { organizationId } = Route.useRouteContext();
  const view = Route.useSearch({ select: (s) => s.view });
  const folderId = useSearch({ strict: false, select: (search) => search.folderId });
  return (
    <PageLayout id="files" aria-label="Files application">
      <FilesSidebar organizationId={organizationId} view={view ?? "all"} folderId={folderId} />
      <PageContent>
        <Outlet />
      </PageContent>
    </PageLayout>
  );
}
