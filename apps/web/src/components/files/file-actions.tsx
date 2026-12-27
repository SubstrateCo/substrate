import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useRef, type ReactElement } from "react";

import { canMoveFile } from "./file-move-rules";
import { FileStarMenuItem } from "./file-shortcuts";
import { useFileActions } from "./use-file-actions";
import { fileDownloadUrl } from "@/api/files/library";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { Download, Ellipsis, FolderInput, Info, Pencil, Trash2, UserPlus } from "lucide-react";

/** With children, wrap a single row/card element to add right-click and long-press actions. */
export function FileActions({
  item,
  onDetails,
  children,
}: {
  item: LibraryRecord;
  onDetails: () => void;
  children?: ReactElement;
}) {
  const { organizationId } = useWorkspaceScope();
  const actions = useFileActions(item);
  const trigger = useRef<HTMLButtonElement>(null);
  const contextTrigger = useRef<HTMLSpanElement>(null);
  const pendingAction = useRef<(() => void) | null>(null);
  const commands = [
    ...(canMoveFile(item)
      ? [{ label: "Move", icon: FolderInput, select: () => actions.open("move") }]
      : []),
    ...(actions.canEdit
      ? [{ label: "Rename", icon: Pencil, select: () => actions.open("rename") }]
      : []),
    {
      label: actions.canShare ? "Share" : "View access",
      icon: UserPlus,
      select: () => actions.open("share"),
    },
    { label: "Details", icon: Info, select: onDetails },
  ];
  const menu = (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              ref={trigger}
              variant="ghost"
              size="icon-sm"
              touchTarget="coarse-square"
              aria-label={`Actions for ${item.name}`}
              onClick={(event) => event.stopPropagation()}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Actions for {item.name}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        onClick={(event) => event.stopPropagation()}
        onCloseAutoFocus={(event) => {
          const run = pendingAction.current;
          pendingAction.current = null;
          if (!run) return;
          event.preventDefault();
          trigger.current?.focus();
          run();
        }}
      >
        {commands.map(({ label, icon: Icon, select }) => (
          <DropdownMenuItem
            key={label}
            onSelect={() => {
              pendingAction.current = select;
            }}
          >
            <Icon aria-hidden="true" />
            {label}
          </DropdownMenuItem>
        ))}
        {item.entityType === "file" && (
          <DropdownMenuItem asChild>
            <a href={fileDownloadUrl(organizationId, item.entityId)} download={item.name}>
              <Download aria-hidden="true" />
              Download
            </a>
          </DropdownMenuItem>
        )}
        <FileStarMenuItem item={item} />
        {actions.canDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                pendingAction.current = () => actions.open("delete");
              }}
            >
              <Trash2 aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <>
      {children ? (
        <ContextMenu>
          <ContextMenuTrigger ref={contextTrigger} asChild>
            {children}
          </ContextMenuTrigger>
          <ContextMenuContent
            onClick={(event) => event.stopPropagation()}
            onCloseAutoFocus={(event) => {
              const run = pendingAction.current;
              pendingAction.current = null;
              if (!run) return;
              event.preventDefault();
              contextTrigger.current?.focus();
              run();
            }}
          >
            {commands.map(({ label, icon: Icon, select }) => (
              <ContextMenuItem
                key={label}
                onSelect={() => {
                  pendingAction.current = select;
                }}
              >
                <Icon aria-hidden="true" />
                {label}
              </ContextMenuItem>
            ))}
            {item.entityType === "file" && (
              <ContextMenuItem asChild>
                <a href={fileDownloadUrl(organizationId, item.entityId)} download={item.name}>
                  <Download aria-hidden="true" />
                  Download
                </a>
              </ContextMenuItem>
            )}
            {actions.canDelete && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  variant="destructive"
                  onSelect={() => {
                    pendingAction.current = () => actions.open("delete");
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  Delete
                </ContextMenuItem>
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
      ) : (
        menu
      )}
      {actions.dialogs}
    </>
  );
}
