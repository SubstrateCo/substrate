import { listLibrary } from "@substrate/contracts/files/library";

import { createFileRoute } from "@tanstack/react-router";

import { FilesWorkspace } from "@/components/files/files-workspace";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/files/")({
  validateSearch: z.object({
    folderId: z.uuid().optional(),
    view: z.enum(["all", "mine", "shared"]).optional(),
    // Names such as `kind` have other types on other routes, and shared names break
    // `(previous) => ...` search updates across routes.
    search: z.string().max(200).optional(),
    fileKind: listLibrary.shape.kind,
  }),
  component: FilesRoute,
});
function FilesRoute() {
  const { folderId, view, search, fileKind } = Route.useSearch();
  return (
    <FilesWorkspace
      key={`${folderId ?? "root"}:${view ?? "all"}`}
      folderId={folderId}
      view={view ?? "all"}
      query={search ?? ""}
      kind={fileKind}
    />
  );
}
