import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { fileViews } from "./file-presentation";
import { FileShortcuts } from "./file-shortcuts";
import { FilesFolderTree } from "./files-folder-tree";
import {
  filesNavigationSearch,
  folderAncestors,
  type FilesNavigationProps,
} from "./files-navigation";
import { PageSidebarGroupTitle } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "cn";
import { ChevronDown, Folder } from "lucide-react";

export function FilesNavigationSheet(props: FilesNavigationProps) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const root = fileViews.find((item) => item.key === props.view)?.label ?? "All files";
  const parent = props.folder?.path?.at(-1)?.name ?? root;
  return (
    <>
      <span className="grid min-w-0 grid-cols-1">
        <Button
          variant="ghost"
          size="row"
          touchTarget="coarse"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <span className="flex min-w-0 flex-col items-start gap-0.5">
            <span className="flex max-w-full items-center gap-1">
              <span className="truncate">{props.folder?.name ?? "Files"}</span>
              <ChevronDown aria-hidden="true" />
            </span>
            {props.folder && (
              <span className="max-w-full truncate text-xs font-normal text-muted-foreground">
                {parent}
              </span>
            )}
          </span>
        </Button>
      </span>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" aria-describedby={undefined}>
          <div className="shrink-0 px-4 pt-4 pb-3">
            <SheetTitle>Navigate files</SheetTitle>
          </div>
          <div className="min-h-0 overflow-y-auto px-3 pb-6">
            <div className="space-y-5">
              <nav aria-label="Current folder path">
                <PageSidebarGroupTitle>Current location</PageSidebarGroupTitle>
                <ul className="space-y-0.5">
                  {[
                    { entityId: undefined, name: root },
                    ...folderAncestors(props.folder),
                    ...(props.folder ? [props.folder] : []),
                  ].map((entry, index) => (
                    <li
                      key={entry.entityId ?? "root"}
                      className={cn(
                        "grid min-w-0",
                        index === 1 && "ml-4",
                        index === 2 && "ml-8",
                        index >= 3 && "ml-12",
                      )}
                    >
                      <Button variant="sidebar" size="selection" asChild>
                        <Link
                          to="/files"
                          search={filesNavigationSearch(
                            props.organizationId,
                            props.view,
                            entry.entityId,
                          )}
                          aria-current={
                            entry.entityId === props.folder?.entityId ? "page" : undefined
                          }
                          onClick={close}
                        >
                          <Folder aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate text-left">{entry.name}</span>
                        </Link>
                      </Button>
                    </li>
                  ))}
                </ul>
              </nav>
              <nav aria-label="File views">
                <PageSidebarGroupTitle>Views</PageSidebarGroupTitle>
                <ul>
                  {fileViews.map(({ key, label, icon: Icon, search }) => (
                    <li key={key} className="grid">
                      <Button variant="sidebar" size="selection" asChild>
                        <Link
                          to="/files"
                          search={{ workspaceId: props.organizationId, ...search }}
                          aria-current={props.view === key && !props.folder ? "page" : undefined}
                          onClick={close}
                        >
                          <Icon aria-hidden="true" />
                          <span className="flex-1 text-left">{label}</span>
                        </Link>
                      </Button>
                    </li>
                  ))}
                </ul>
              </nav>
              <FilesFolderTree {...props} onNavigate={close} />
              <FileShortcuts onNavigate={close} />
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
