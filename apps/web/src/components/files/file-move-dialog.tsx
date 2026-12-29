import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import {
  browsableMoveFolder,
  canMoveFilesTo,
  fileCapabilities,
  topLevelMoveItems,
} from "./file-move-rules";
import { useCreateFolder } from "./use-create-folder";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { useCursorPages } from "@/components/data-table/pagination/use-cursor-pages";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { AccessSheet, AccessSheetBody } from "@/components/records/management/access-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { resourceState } from "@/lib/resource-state";
import {
  fileLibraryOptions,
  fileRecordOptions,
  useFileLibraryMutations,
} from "@/queries/files/library";
import { ChevronRight, Folder, FolderPlus } from "lucide-react";

export function FileMoveDialog({
  items,
  initialFolder,
  onClose,
  onMoved,
}: {
  items: LibraryRecord[];
  initialFolder?: LibraryRecord;
  onClose: () => void;
  onMoved: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const { topLevel, restricted, description, start } = moveSelection(items, initialFolder);
  const [folderId, setFolderId] = useState(start);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // A failed bulk move keeps only unfinished items in this dialog. Completed moves are not retried.
  const [remaining, setRemaining] = useState(topLevel);
  const mutations = useFileLibraryMutations(organizationId);
  const current = useQuery(fileRecordOptions(organizationId, folderId ?? undefined));
  const folder = folderId ? current.data : null;
  const search = useSearchDebounce(query, `${organizationId}:${folderId}`);
  const navigate = (id: string | null) => {
    setFolderId(id);
    setQuery("");
    setError(null);
  };
  const { allowed, canCreate, destination } = moveDestination(remaining, folder, !!restricted);
  const move = async () => {
    if (!allowed || pending) return;
    setPending(true);
    setError(null);
    try {
      for (const item of remaining) {
        await mutations.update.mutateAsync({
          requestId: crypto.randomUUID(),
          recordId: item.entityId,
          parentFolderId: folderId,
          confirmAccessChange: fileCapabilities(item).canManageAccess,
        });
        setRemaining((unfinished) =>
          unfinished.filter((record) => record.entityId !== item.entityId),
        );
      }
      onMoved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error("Couldn’t move these items."));
    }
    setPending(false);
  };
  const createFolder = useCreateFolder(mutations.create, folderId, navigate);
  return (
    <>
      <AccessSheet
        title={items.length === 1 ? `Move ${items[0]!.name}` : `Move ${items.length} items`}
        description={description}
        pending={pending || mutations.create.isPending}
        onClose={onClose}
      >
        <AccessSheetBody>
          <DestinationPath
            folder={folder}
            restricted={restricted}
            pending={pending}
            navigate={navigate}
          />
          {folderId && (
            <ResourceBoundary
              state={resourceState(current)}
              name="destination folder"
              onRetry={() => void current.refetch()}
            >
              {() => null}
            </ResourceBoundary>
          )}
          <div className="flex items-center gap-2">
            <Input
              aria-label="Search destination folders"
              placeholder="Search folders"
              value={query}
              maxLength={200}
              disabled={pending}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Button
              variant="outline"
              size="sm"
              touchTarget="medium"
              disabled={pending || !canCreate}
              onClick={createFolder.open}
            >
              <FolderPlus aria-hidden="true" />
              New folder
            </Button>
          </div>
          <DestinationFolders
            organizationId={organizationId}
            folderId={folderId}
            query={query}
            search={search}
            pending={pending}
            remaining={remaining}
            navigate={navigate}
          />
        </AccessSheetBody>
        <div className="grid shrink-0 gap-4 border-t px-5 py-4">
          <FormMessage error={error} />
          <p className="text-sm text-muted-foreground">Destination: {destination}</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" touchTarget="medium" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <PendingButton
              touchTarget="medium"
              disabled={!allowed || search.pending}
              pending={pending}
              onClick={move}
            >
              Move here
            </PendingButton>
          </div>
        </div>
      </AccessSheet>
      {createFolder.dialog}
    </>
  );
}

function moveDestination(
  items: LibraryRecord[],
  folder: LibraryRecord | null | undefined,
  restricted: boolean,
) {
  if (folder === undefined)
    return { allowed: false, canCreate: false, destination: "Loading folder…" };
  return {
    allowed: canMoveFilesTo(items, folder),
    canCreate: folder ? browsableMoveFolder(items, folder) : !restricted,
    destination: folder?.name ?? "My files",
  };
}

function moveSelection(items: LibraryRecord[], initialFolder?: LibraryRecord) {
  const topLevel = topLevelMoveItems(items);
  const restricted = topLevel.find((item) => !fileCapabilities(item).canManageAccess);
  const includesOwnedItems = topLevel.some((item) => fileCapabilities(item).canManageAccess);
  let description =
    "Items and their contents will use the destination’s access. Moving to My files makes them private to you.";
  if (restricted) {
    description = includesOwnedItems
      ? "Items you do not own must stay within their top-level folder and keep their access. Items you own and their contents will use the destination’s access, which may give other people access."
      : "Choose a folder within the same top-level folder. Access stays the same.";
  }
  const start =
    initialFolder?.entityId ?? restricted?.accessEntityId ?? items[0]?.parentFolderId ?? null;
  return { topLevel, restricted, description, start };
}

type DestinationNavigation = { pending: boolean; navigate: (id: string | null) => void };

function DestinationPath({
  folder,
  restricted,
  pending,
  navigate,
}: DestinationNavigation & {
  folder: LibraryRecord | null | undefined;
  restricted?: LibraryRecord;
}) {
  const path = folder ? [...(folder.path ?? []), folder] : [];
  const restrictedIndex = restricted
    ? path.findIndex((part) => part.entityId === restricted.accessEntityId)
    : -1;
  const visiblePath = restricted ? path.slice(Math.max(0, restrictedIndex)) : path;
  return (
    <nav aria-label="Destination path" className="flex flex-wrap items-center gap-0.5">
      {!restricted && (
        <Button
          variant="ghost"
          size="sm"
          touchTarget="medium"
          disabled={pending}
          onClick={() => navigate(null)}
        >
          My files
        </Button>
      )}
      {visiblePath.map((part) => (
        <span key={part.entityId} className="flex min-w-0 items-center gap-0.5">
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <Button
            variant="ghost"
            size="sm"
            touchTarget="medium"
            disabled={pending}
            aria-current={part.entityId === folder?.entityId ? "location" : undefined}
            onClick={() => navigate(part.entityId)}
          >
            <span className="truncate">{part.name}</span>
          </Button>
        </span>
      ))}
    </nav>
  );
}

function DestinationFolders({
  organizationId,
  folderId,
  query,
  search,
  pending,
  remaining,
  navigate,
}: DestinationNavigation & {
  organizationId: string;
  folderId: string | null;
  query: string;
  search: ReturnType<typeof useSearchDebounce>;
  remaining: LibraryRecord[];
}) {
  const pages = useCursorPages<string>(`${folderId}:${search.query}`);
  const folders = useQuery(
    fileLibraryOptions(organizationId, {
      parentFolderId: search.query ? undefined : folderId,
      kind: "folder",
      view: "all",
      query: search.query || undefined,
      limit: 50,
      cursor: pages.cursor,
    }),
  );
  const pager = pages.pager("Folders", folders.data?.nextCursor, folders.isFetching || pending);
  return (
    <>
      <ResourceBoundary
        state={resourceState(folders)}
        name="folders"
        onRetry={() => void folders.refetch()}
      >
        {(data) => {
          const choices = data.items.filter((record) => browsableMoveFolder(remaining, record));
          return choices.length ? (
            <ul aria-label="Destination folders" className="grid gap-1">
              {choices.map((record) => (
                <li key={record.entityId}>
                  <Button
                    variant="row"
                    size="row"
                    touchTarget="medium"
                    disabled={pending || search.pending}
                    onClick={() => navigate(record.entityId)}
                  >
                    <Folder aria-hidden="true" />
                    <span className="min-w-0 flex-1 text-left">
                      <span className="block truncate">{record.name}</span>
                      {search.query && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {["My files", ...(record.path ?? []).map((part) => part.name)].join(
                            " / ",
                          )}
                        </span>
                      )}
                    </span>
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <ContentNotice
              variant="inline"
              icon={Folder}
              title={query ? "No matching folders" : "No destination folders here"}
              description="You can move here or create a new folder if you have access."
            />
          );
        }}
      </ResourceBoundary>
      {pager && <Pager {...pager} />}
    </>
  );
}
