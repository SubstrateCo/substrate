import type { LibraryRecord, ListLibrary } from "@substrate/contracts/files/library";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { filesNavigationSearch, folderAncestors } from "./files-navigation";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PageSidebarGroupTitle } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { fileLibraryOptions } from "@/queries/files/library";
import { ChevronDown, ChevronRight, Folder, FolderOpen } from "lucide-react";

type TreeProps = {
  organizationId: string;
  view: ListLibrary["view"];
  folder?: LibraryRecord;
  onNavigate?: () => void;
};

export function FilesFolderTree(props: TreeProps) {
  const ancestorIds = folderAncestors(props.folder)
    .map((entry) => entry.entityId)
    .join(",");
  const [tree, setTree] = useState(() => ({
    ancestorIds,
    expanded: new Set(ancestorIds ? ancestorIds.split(",") : []),
  }));
  if (tree.ancestorIds !== ancestorIds) {
    setTree({
      ancestorIds,
      expanded: new Set([...tree.expanded, ...(ancestorIds ? ancestorIds.split(",") : [])]),
    });
  }
  function toggle(id: string) {
    setTree((previous) => {
      const next = new Set(previous.expanded);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { ...previous, expanded: next };
    });
  }
  return (
    <nav aria-label="Folders">
      <PageSidebarGroupTitle>Folders</PageSidebarGroupTitle>
      <FolderChildren {...props} parentFolderId={null} expanded={tree.expanded} onToggle={toggle} />
    </nav>
  );
}

function FolderChildren({
  parentFolderId,
  expanded,
  onToggle,
  cursor,
  autoReveal = true,
  ...props
}: TreeProps & {
  parentFolderId: string | null;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  cursor?: string;
  autoReveal?: boolean;
}) {
  const [more, setMore] = useState(false);
  const query = useQuery(
    fileLibraryOptions(props.organizationId, {
      parentFolderId,
      kind: "folder",
      view: props.view,
      limit: 50,
      cursor,
    }),
  );
  if (!query.data) {
    return (
      <div className="px-2 py-2">
        <ContentNotice
          variant="inline"
          align="start"
          tone={query.isError ? "error" : "default"}
          title={query.isError ? "Couldn’t load folders" : "Loading folders…"}
          action={
            query.isError ? (
              <Button variant="ghost" size="xs" onClick={() => void query.refetch()}>
                Try again
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }
  const { items, nextCursor } = query.data;
  const location = [...folderAncestors(props.folder), ...(props.folder ? [props.folder] : [])];
  const childIndex =
    parentFolderId === null
      ? 0
      : location.findIndex((entry) => entry.entityId === parentFolderId) + 1;
  const revealId =
    parentFolderId === null || childIndex > 0 ? location[childIndex]?.entityId : undefined;
  const revealNext = autoReveal && !!revealId && !items.some((item) => item.entityId === revealId);
  return (
    <>
      <ul className="space-y-0.5">
        {items.map((item) => {
          const open = expanded.has(item.entityId);
          const Icon = open ? FolderOpen : Folder;
          return (
            <li key={item.entityId}>
              <div className="flex min-w-0 items-center gap-0.5">
                <IconAction
                  label={`${open ? "Collapse" : "Expand"} ${item.name}`}
                  size="icon-xs"
                  touchTarget="small"
                  aria-expanded={open}
                  onClick={() => onToggle(item.entityId)}
                >
                  {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                </IconAction>
                <div className="grid min-w-0 flex-1">
                  <Button variant="sidebar" touchTarget="medium" asChild>
                    <Link
                      to="/files"
                      search={filesNavigationSearch(
                        props.organizationId,
                        props.view,
                        item.entityId,
                      )}
                      aria-current={props.folder?.entityId === item.entityId ? "page" : undefined}
                      onClick={props.onNavigate}
                    >
                      <Icon aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-left">{item.name}</span>
                    </Link>
                  </Button>
                </div>
              </div>
              {open && (
                <div className="ml-3 border-l pl-2">
                  <FolderChildren
                    {...props}
                    parentFolderId={item.entityId}
                    expanded={expanded}
                    onToggle={onToggle}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!items.length && !cursor && (
        <div className="px-2 py-2">
          <ContentNotice variant="inline" align="start" title="No folders" />
        </div>
      )}
      {nextCursor &&
        (more || revealNext ? (
          <FolderChildren
            {...props}
            parentFolderId={parentFolderId}
            expanded={expanded}
            onToggle={onToggle}
            cursor={nextCursor}
            autoReveal={revealNext}
          />
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setMore(true)}>
            More folders
          </Button>
        ))}
    </>
  );
}
