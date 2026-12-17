import { listLibrary } from "@substrate/contracts/files/library";

import { createFileRoute } from "@tanstack/react-router";

import { FilesSidebar } from "@/components/files/files-sidebar";
import { FilesWorkspace } from "@/components/files/files-workspace";
import { PageBody, PageContent, PageLayout } from "@/components/layout/page-layout";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/files/")({
  validateSearch: z.object({
    folderId: z.uuid().optional(),
    view: listLibrary.shape.view.unwrap().optional(),
    // Names such as `kind` have other types on other routes, and shared names break
    // `(previous) => ...` search updates across routes.
    search: z.string().max(200).optional(),
    fileKind: listLibrary.shape.kind,
  }),
  component: FilesRoute,
});
function FilesRoute() {
  const { organizationId } = Route.useRouteContext();
  const { folderId, view, search, fileKind } = Route.useSearch();
  return (
    <PageLayout id="files" aria-label="Files application">
      <FilesSidebar organizationId={organizationId} view={view ?? "all"} />
      <PageContent key={`${folderId ?? "root"}:${view ?? "all"}`}>
        <PageBody>
          <FilesWorkspace
            folderId={folderId}
            view={view ?? "all"}
            query={search ?? ""}
            kind={fileKind}
          />
        </PageBody>
      </PageContent>
    </PageLayout>
  );
}
