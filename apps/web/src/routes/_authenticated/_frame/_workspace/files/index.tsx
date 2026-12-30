import { listLibrary } from "@substrate/contracts/files/library";

import { createFileRoute } from "@tanstack/react-router";

import { FilesWorkspace } from "@/components/files/files-workspace";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/files/")({
  validateSearch: z.object({
    folderId: z.uuid().optional(),
    // Names such as `kind` have other types on other routes, and shared names break
    // `(previous) => ...` search updates across routes.
    search: z.string().max(200).optional(),
    fileKind: listLibrary.shape.kind,
    fileLabelIds: listLibrary.shape.labelIds,
    fileScope: z.literal("all").optional(),
  }),
  component: FilesRoute,
});

function FilesRoute() {
  const { folderId, view, search, fileKind, fileLabelIds, fileScope } = Route.useSearch();
  return (
    <FilesWorkspace
      key={`${view}:${folderId}`}
      folderId={folderId}
      view={view ?? "all"}
      query={search ?? ""}
      kind={fileKind}
      labelIds={fileLabelIds}
      allFolders={fileScope === "all"}
    />
  );
}
