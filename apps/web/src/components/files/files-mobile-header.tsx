import type { StorageUsage } from "@substrate/contracts/files/input";
import type { LibraryRecord, ListLibrary } from "@substrate/contracts/files/library";

import { Link } from "@tanstack/react-router";

import { fileViews } from "./file-presentation";
import { filesNavigationSearch } from "./files-navigation";
import { FilesNavigationSheet } from "./files-navigation-sheet";
import { storageMeter } from "./storage-level";
import { StorageAddIcon, StorageUsageIndicator } from "./storage-usage";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ArrowLeft,
  Ellipsis,
  FolderPlus,
  Info,
  LayoutGrid,
  List,
  Search,
  Upload,
} from "lucide-react";

export function FilesMobileHeader({
  organizationId,
  folder,
  view,
  onSearch,
  searching,
  canEdit,
  uploading,
  onUpload,
  onCreate,
  onDetails,
  layout,
  onLayoutChange,
  storage,
}: {
  organizationId: string;
  folder?: LibraryRecord;
  view: ListLibrary["view"];
  onSearch: () => void;
  searching: boolean;
  canEdit: boolean;
  uploading: boolean;
  onUpload: () => void;
  onCreate: () => void;
  onDetails: () => void;
  layout: string;
  onLayoutChange: (value: "list" | "grid") => void;
  storage?: StorageUsage;
}) {
  return (
    <PageHeader
      variant="pane"
      title={<FilesNavigationSheet organizationId={organizationId} folder={folder} view={view} />}
      leading={
        folder && (
          <IconAction label="Back to parent folder" size="icon-touch" asChild>
            <Link
              to="/files"
              search={filesNavigationSearch(
                organizationId,
                view,
                folder.parentFolderId ?? undefined,
              )}
            >
              <ArrowLeft aria-hidden="true" />
            </Link>
          </IconAction>
        )
      }
      actions={
        <>
          {uploading && (
            <span role="status" className="sr-only">
              Uploading files…
            </span>
          )}
          <IconAction
            label="Search files"
            size="icon-touch"
            aria-expanded={searching}
            onClick={onSearch}
          >
            <Search aria-hidden="true" />
          </IconAction>
          <DropdownMenu>
            <ActionTooltip label="Add files or folder">
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-touch"
                  aria-label="Add files or folder"
                  aria-description={
                    storage
                      ? `${storageMeter(storage).percent}% of workspace storage used`
                      : undefined
                  }
                  disabled={!canEdit}
                >
                  <StorageAddIcon usage={storage} />
                </Button>
              </DropdownMenuTrigger>
            </ActionTooltip>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={uploading} onSelect={onUpload}>
                <Upload aria-hidden="true" />
                {uploading ? "Uploading files…" : "Upload files"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onCreate}>
                <FolderPlus aria-hidden="true" />
                New folder
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <ActionTooltip label="Files options">
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-touch" aria-label="Files options">
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
            </ActionTooltip>
            <DropdownMenuContent align="end">
              {folder && (
                <>
                  <DropdownMenuItem onSelect={onDetails}>
                    <Info aria-hidden="true" />
                    Folder details
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuLabel>Layout</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={layout}
                onValueChange={(value) => {
                  if (value === "list" || value === "grid") onLayoutChange(value);
                }}
              >
                <DropdownMenuRadioItem value="list">
                  <List aria-hidden="true" />
                  List
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="grid">
                  <LayoutGrid aria-hidden="true" />
                  Thumbnails
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              {storage && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Workspace storage</DropdownMenuLabel>
                  <StorageUsageIndicator usage={storage} amounts />
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  );
}

export function FilesMobileNavigation({
  organizationId,
  view,
}: {
  organizationId: string;
  view: ListLibrary["view"];
}) {
  const labels = { all: "All", mine: "Mine", shared: "Shared" };
  return (
    <nav aria-label="File views" className="flex gap-1 px-3 py-1">
      {fileViews.map(({ key, search }) => (
        <Button
          key={key}
          variant={view === key ? "accent" : "ghost"}
          size="selection"
          asChild
          aria-current={view === key ? "page" : undefined}
        >
          <Link to="/files" search={{ workspaceId: organizationId, ...search }} className="flex-1">
            <span className="text-xs">{labels[key]}</span>
          </Link>
        </Button>
      ))}
    </nav>
  );
}
