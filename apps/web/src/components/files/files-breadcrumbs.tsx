import { Link } from "@tanstack/react-router";

import { fileViews } from "./file-presentation";
import {
  filesNavigationSearch,
  folderAncestors,
  type FilesNavigationProps,
} from "./files-navigation";
import { Button } from "@/components/ui/button";
import { ChevronRight } from "lucide-react";

export function FilesBreadcrumbs({ organizationId, folder, view }: FilesNavigationProps) {
  return (
    <div className="inline-flex max-w-2/5 min-w-0 items-center gap-2 align-middle">
      {folder && (
        <nav aria-label="Folder path" className="inline-flex min-w-0 items-center gap-0.5">
          <Button variant="ghost" size="sm" asChild>
            <Link to="/files" search={filesNavigationSearch(organizationId, view)}>
              {fileViews.find((item) => item.key === view)?.label}
            </Link>
          </Button>
          <span className="inline-flex min-w-0 items-center gap-0.5 overflow-x-auto">
            {folderAncestors(folder).map((ancestor) => (
              <span key={ancestor.entityId} className="inline-flex shrink-0 items-center gap-0.5">
                <ChevronRight aria-hidden="true" className="size-3 text-muted-foreground" />
                <Button variant="ghost" size="sm" asChild>
                  <Link
                    to="/files"
                    search={filesNavigationSearch(organizationId, view, ancestor.entityId)}
                  >
                    {ancestor.name}
                  </Link>
                </Button>
              </span>
            ))}
          </span>
          <ChevronRight aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        </nav>
      )}
    </div>
  );
}
