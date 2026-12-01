import { createFileRoute } from "@tanstack/react-router";

import { FilesWorkspace } from "@/components/files/files-workspace";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/files/")({
  validateSearch: z.object({
    folderId: z.uuid().optional(),
    view: z.enum(["all", "mine", "shared"]).optional(),
  }),
  component: FilesRoute,
});
function FilesRoute() {
  const { folderId, view } = Route.useSearch();
  return (
    <FilesWorkspace
      key={`${folderId ?? "root"}:${view ?? "all"}`}
      folderId={folderId}
      view={view ?? "all"}
    />
  );
}
