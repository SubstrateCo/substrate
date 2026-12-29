import type { RecordSidebarType } from "@substrate/contracts/record-sidebar";

import type { LinkProps } from "@tanstack/react-router";

import { useState, type ReactElement, type ReactNode } from "react";

import { RowDropEdge, SectionDropZone, SidebarDrag } from "./sidebar-drag";
import { SidebarGroup } from "./sidebar-group";
import { moveSidebarGroup, sidebarDropAfter } from "./sidebar-order";
import type { useRecordGroupDialog } from "./use-record-group-dialog";
import { useSidebarDrag } from "./use-sidebar-drag";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import {
  contextMenuKit,
  dropdownMenuKit,
  type MenuKit,
} from "@/components/layout/actions/menu-kit";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { RowActions } from "@/components/layout/actions/row-actions";
import { moveRovingFocus } from "@/components/layout/roving-focus";
import { IntentLink } from "@/components/links/intent-link";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import type { NavigationIntent } from "@/queries/navigation/intent-prefetch";
import { useRecordSidebar } from "@/queries/record-sidebar";
import type { RecordSidebarGroup } from "@/queries/record-sidebar-order";
import { useDraggable } from "@dnd-kit/core";
import { cn } from "cn";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Folder,
  FolderPlus,
  GripVertical,
  Pencil,
  Trash2,
} from "lucide-react";
import { z } from "zod";

type SidebarChild = {
  id: string;
  name: string;
  icon: ReactNode;
  link: LinkProps;
  intent?: NavigationIntent;
};
type SidebarItem = SidebarChild & { children?: SidebarChild[] };

const nameSchema = z.object({ name: z.string().trim().min(1, "Enter a group name.").max(80) });
const groupDragId = (id: string) => `group:${id}`;

export function RecordSidebarGroups({
  dialog,
  entityType,
  items,
  selectedId,
  selectedChildId,
  onSelect,
  search = "",
}: {
  dialog: ReturnType<typeof useRecordGroupDialog>;
  entityType: RecordSidebarType;
  items: SidebarItem[];
  selectedId?: string;
  selectedChildId?: string;
  onSelect?: (id: string) => void;
  search?: string;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const { sections, place, reorder, create, rename, remove, error, pending } = useRecordSidebar(
    organizationId,
    userId,
    entityType,
    items.map((item) => item.id),
  );
  const mobile = !useMinWidth("md");
  const preference = preferences.recordSidebarSections({ userId, organizationId, entityType });
  const collapsed = usePreference(preference);
  const { open, save, saveError } = dialog;
  const groups = sections.filter(
    (section): section is RecordSidebarGroup & { id: string } => section.id !== null,
  );
  const groupIds = groups.map((section) => section.id);
  const draggedGroup = (id: string) => groups.find((section) => groupDragId(section.id) === id);
  const byId = new Map(items.map((item) => [item.id, item]));
  const query = search.trim().toLocaleLowerCase();
  const menu = (
    item: SidebarItem,
    section: RecordSidebarGroup,
    kit: MenuKit,
    later: (action: () => void) => void,
  ) => {
    const { Item, Label, RadioGroup, RadioItem, Separator, Sub, SubTrigger, SubContent } = kit;
    const index = section.itemIds.indexOf(item.id);
    const choices = (
      <>
        <RadioGroup
          value={section.id ?? ""}
          onValueChange={(value) => {
            const target = sections.find((candidate) => (candidate.id ?? "") === value);
            if (target)
              place(
                item.id,
                target.id,
                target.itemIds.filter((id) => id !== item.id).at(-1) ?? null,
              );
          }}
        >
          {sections.map((target) => (
            <RadioItem key={target.id ?? ""} value={target.id ?? ""} disabled={pending}>
              <Folder aria-hidden="true" />
              <span className="truncate">{target.name}</span>
            </RadioItem>
          ))}
        </RadioGroup>
        <Item disabled={pending} onSelect={() => later(() => open({ kind: "create", item }))}>
          <FolderPlus aria-hidden="true" />
          Move to new group…
        </Item>
      </>
    );
    return (
      <>
        {sections.length > 8 ? (
          <Sub>
            <SubTrigger>Move to</SubTrigger>
            <SubContent>{choices}</SubContent>
          </Sub>
        ) : (
          <>
            <Label>Move to</Label>
            {choices}
          </>
        )}
        <Separator />
        <Item
          disabled={pending || index <= 0}
          onSelect={() => place(item.id, section.id, section.itemIds[index - 2] ?? null)}
        >
          <ArrowUp aria-hidden="true" />
          Move up
        </Item>
        <Item
          disabled={pending || index < 0 || index >= section.itemIds.length - 1}
          onSelect={() => place(item.id, section.id, section.itemIds[index + 1]!)}
        >
          <ArrowDown aria-hidden="true" />
          Move down
        </Item>
      </>
    );
  };
  const row = (item: SidebarItem, section: RecordSidebarGroup) => (
    <RecordRow
      key={item.id}
      item={item}
      section={section}
      selected={item.id === selectedId}
      selectedChildId={item.id === selectedId ? selectedChildId : undefined}
      mobile={mobile}
      pending={pending}
      onSelect={onSelect}
      menu={(kit, later) => menu(item, section, kit, later)}
    />
  );
  const currentDialog = dialog.value;
  return (
    <>
      <SidebarDrag
        renderOverlay={(id) => {
          const item = byId.get(id);
          const group = draggedGroup(id);
          return (
            <div
              className={cn(
                buttonVariants({ variant: "sidebar" }),
                "w-56 justify-start bg-popover shadow-floating ring-1 ring-foreground/10",
              )}
            >
              {item?.icon}
              <span className="truncate">{item?.name ?? group?.name}</span>
            </div>
          );
        }}
        onDrop={(id, target) => {
          if (pending) return;
          const group = draggedGroup(id);
          if (group) {
            const from = groupIds.indexOf(group.id);
            const to =
              target.sectionId === null ? groupIds.length : groupIds.indexOf(target.sectionId);
            const before = to > from ? (groupIds[to + 1] ?? null) : target.sectionId;
            const next = moveSidebarGroup(groupIds, group.id, before);
            if (next.some((value, index) => value !== groupIds[index])) reorder(next);
            return;
          }
          if (!byId.has(id)) return;
          const section = sections.find((candidate) => candidate.id === target.sectionId);
          if (!section) return;
          if (target.row) {
            const after = sidebarDropAfter(section.itemIds, id, target.row);
            if (after !== undefined) place(id, section.id, after);
          } else if (!section.itemIds.includes(id)) {
            place(id, section.id, section.itemIds.at(-1) ?? null);
          }
        }}
      >
        <div
          className="space-y-5"
          onKeyDown={(event) => moveRovingFocus(event, "[data-record-sidebar-item]")}
        >
          {error && (
            <ContentNotice
              variant="inline"
              title="Could not load sidebar groups"
              description={error.message}
            />
          )}
          {sections.map((section) => {
            const listed = section.itemIds.flatMap((id) => {
              const item = byId.get(id);
              return item && (!query || item.name.toLocaleLowerCase().includes(query))
                ? [item]
                : [];
            });
            if (section.id === null && !listed.length) return null;
            const key = section.id ?? "ungrouped";
            if (section.id === null && !groups.length) {
              return (
                <SectionDropZone
                  key={key}
                  id={`section:${key}`}
                  target={{ sectionId: null, label: section.name }}
                >
                  <div className="flex flex-col gap-0.5">
                    {listed.map((item) => row(item, section))}
                  </div>
                </SectionDropZone>
              );
            }
            const folded = !query && (collapsed[key] ?? false);
            const pinned = folded ? listed.find((item) => item.id === selectedId) : undefined;
            const at = section.id ? groupIds.indexOf(section.id) : -1;
            return (
              <SectionDropZone
                key={key}
                id={`section:${key}`}
                target={{ sectionId: section.id, label: section.name }}
              >
                <SidebarGroup
                  label={section.name}
                  count={listed.length}
                  collapsed={folded}
                  mobile={mobile}
                  custom={section.id !== null}
                  onOpenChange={(value) => preference.write({ ...collapsed, [key]: !value })}
                  pinned={pinned && row(pinned, section)}
                  actions={
                    section.id !== null && (
                      <GroupActions
                        id={section.id}
                        name={section.name}
                        pending={pending}
                        first={at === 0}
                        last={at === groupIds.length - 1}
                        onMove={(direction) => {
                          const next = [...groupIds];
                          [next[at], next[at + direction]] = [next[at + direction]!, next[at]!];
                          reorder(next);
                        }}
                        onRename={() =>
                          open({ kind: "rename", id: section.id!, name: section.name })
                        }
                        onDelete={() =>
                          open({ kind: "delete", id: section.id!, name: section.name })
                        }
                      />
                    )
                  }
                >
                  <div className="mt-0.5 flex flex-col gap-0.5">
                    {listed.filter((item) => item !== pinned).map((item) => row(item, section))}
                  </div>
                  {!listed.length && (
                    <div className="px-2 py-1">
                      <ContentNotice
                        variant="inline"
                        title={query ? "No matching records" : "Drag records here"}
                      />
                    </div>
                  )}
                </SidebarGroup>
              </SectionDropZone>
            );
          })}
        </div>
      </SidebarDrag>
      {currentDialog?.kind === "delete" ? (
        <ConfirmDialog
          title={`Delete “${currentDialog.name}”?`}
          description="Its records move back to Ungrouped. No records are deleted."
          confirmLabel="Delete group"
          destructive
          pending={pending}
          error={saveError}
          onClose={dialog.close}
          onRestoreFocus={dialog.restoreFocus}
          onConfirm={() => void save(() => remove(currentDialog.id))}
        />
      ) : (
        currentDialog && (
          <NameDialog
            title={currentDialog.kind === "rename" ? "Rename group" : "New group"}
            description={
              currentDialog.kind === "create" && currentDialog.item
                ? `Move ${currentDialog.item.name} to this group. Only you see your groups.`
                : "Only you see your groups."
            }
            name={currentDialog.kind === "rename" ? currentDialog.name : ""}
            field={{
              id: "record-sidebar-group-name",
              label: "Group name",
              maxLength: 80,
              autoFocus: true,
            }}
            requireName
            schema={nameSchema}
            saveLabel={currentDialog.kind === "rename" ? "Save" : "Create group"}
            pending={pending}
            error={saveError}
            onClose={dialog.close}
            onRestoreFocus={dialog.restoreFocus}
            onSave={(name) =>
              save(() =>
                currentDialog.kind === "rename"
                  ? rename(currentDialog.id, name)
                  : create(name, currentDialog.item?.id),
              )
            }
          />
        )
      )}
    </>
  );
}

function RecordRow({
  item,
  section,
  selected,
  selectedChildId,
  mobile,
  pending,
  onSelect,
  menu,
}: {
  item: SidebarItem;
  section: RecordSidebarGroup;
  selected: boolean;
  selectedChildId?: string;
  mobile: boolean;
  pending: boolean;
  onSelect?: (id: string) => void;
  menu: (kit: MenuKit, later: (action: () => void) => void) => ReactNode;
}) {
  const drag = useSidebarDrag(item.id, section.id, section.name, pending);
  const active = selected ? (selectedChildId ?? item.id) : undefined;
  const [previousActive, setPreviousActive] = useState(active);
  const [expanded, setExpanded] = useState(selected);
  if (active !== previousActive) {
    setPreviousActive(active);
    if (active) setExpanded(true);
  }
  const children = item.children ?? [];
  const row = (
    <RecordRowMenu
      name={item.name}
      menu={menu}
      renderRow={(button) => (
        <div
          ref={drag.ref}
          className={cn(
            "group/row relative max-md:flex max-md:items-center max-md:gap-1",
            drag.isDragging && "opacity-40",
          )}
        >
          <div className="flex min-w-0 items-center max-md:flex-1 max-md:shrink-0">
            {children.length > 0 && (
              <CollapsibleTrigger asChild>
                <IconAction
                  label={`${expanded ? "Collapse" : "Expand"} ${item.name} views`}
                  size={mobile ? "icon-touch" : "icon-xs"}
                >
                  <ChevronRight
                    aria-hidden="true"
                    className={cn("size-3.5", expanded && "rotate-90")}
                  />
                </IconAction>
              </CollapsibleTrigger>
            )}
            <div className="grid min-w-0 flex-1 grid-cols-1">
              <Button asChild variant="sidebar" size={mobile ? "selection" : "default"}>
                <IntentLink
                  {...item.link}
                  {...drag.listeners}
                  intent={
                    item.intent && {
                      ...item.intent,
                      enabled: (item.intent.enabled ?? true) && !selected && !drag.isDragging,
                    }
                  }
                  draggable={false}
                  data-record-sidebar-item=""
                  aria-current={selected && !selectedChildId ? "page" : undefined}
                  onClickCapture={(event) => {
                    if (!drag.endsDrag()) return;
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={() => onSelect?.(item.id)}
                >
                  {mobile ? (
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-inset text-foreground">
                      <span className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-sm">
                        {item.icon}
                      </span>
                    </span>
                  ) : (
                    item.icon
                  )}
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate",
                      mobile && "font-medium text-foreground",
                    )}
                  >
                    {item.name}
                  </span>
                </IntentLink>
              </Button>
            </div>
          </div>
          <div className="absolute inset-y-0 right-1 flex items-center max-md:static">
            <RowActions label={`${item.name} actions`} alwaysVisible={mobile}>
              {button}
            </RowActions>
          </div>
          <RowDropEdge itemId={item.id} />
        </div>
      )}
    />
  );
  if (!children.length) return row;
  return (
    <Collapsible open={expanded} onOpenChange={setExpanded}>
      {row}
      <CollapsibleContent>
        <ul aria-label={`${item.name} views`} className="ms-12 space-y-0.5">
          {children.map((child) => (
            <li key={child.id} className="grid min-w-0 grid-cols-1">
              <Button asChild variant="sidebar" size={mobile ? "selection" : "default"}>
                <IntentLink
                  {...child.link}
                  intent={child.intent}
                  data-record-sidebar-item=""
                  aria-current={selected && child.id === selectedChildId ? "page" : undefined}
                >
                  {child.icon}
                  <span className="min-w-0 flex-1 truncate">{child.name}</span>
                </IntentLink>
              </Button>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

function RecordRowMenu({
  name,
  menu,
  renderRow,
}: {
  name: string;
  menu: (kit: MenuKit, later: (action: () => void) => void) => ReactNode;
  renderRow: (button: ReactNode) => ReactElement;
}) {
  const dropdown = useAfterClose();
  const context = useAfterClose();
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {renderRow(
          <DropdownMenu>
            <MoreActionsTrigger
              label="More options"
              size="icon-xs"
              aria-label={`More options for ${name}`}
            />
            <DropdownMenuContent align="end" onCloseAutoFocus={dropdown.onCloseAutoFocus}>
              {menu(dropdownMenuKit, dropdown.later)}
            </DropdownMenuContent>
          </DropdownMenu>,
        )}
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={context.onCloseAutoFocus}>
        {menu(contextMenuKit, context.later)}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function GroupActions({
  id,
  name,
  pending,
  first,
  last,
  onMove,
  onRename,
  onDelete,
}: {
  id: string;
  name: string;
  pending: boolean;
  first: boolean;
  last: boolean;
  onMove: (direction: -1 | 1) => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { setNodeRef, listeners } = useDraggable({
    id: groupDragId(id),
    data: { itemId: groupDragId(id) },
    disabled: pending,
  });
  const menu = useAfterClose();
  return (
    <>
      <span className="inline-flex touch-none" data-sidebar-drag-handle="">
        <IconAction
          ref={setNodeRef}
          label={`Drag ${name} to reorder`}
          size="icon-xs"
          disabled={pending}
          {...listeners}
        >
          <GripVertical aria-hidden="true" />
        </IconAction>
      </span>
      <DropdownMenu>
        <MoreActionsTrigger
          label="Group options"
          size="icon-xs"
          aria-label={`Options for ${name}`}
        />
        <DropdownMenuContent align="end" onCloseAutoFocus={menu.onCloseAutoFocus}>
          <DropdownMenuItem disabled={pending} onSelect={() => menu.later(onRename)}>
            <Pencil aria-hidden="true" />
            Rename group…
          </DropdownMenuItem>
          <DropdownMenuItem disabled={pending || first} onSelect={() => onMove(-1)}>
            <ArrowUp aria-hidden="true" />
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem disabled={pending || last} onSelect={() => onMove(1)}>
            <ArrowDown aria-hidden="true" />
            Move down
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={pending}
            onSelect={() => menu.later(onDelete)}
          >
            <Trash2 aria-hidden="true" />
            Delete group…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
