import type { TaskLayoutPlacement, TaskLayoutSection } from "@substrate/contracts/tasks/layouts";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";

import {
  changeLayoutPlacement,
  initialLayoutPlacements,
  layoutGridGap,
  layoutGridRowHeight,
  layoutNearestRow,
  layoutRowOffset,
  layoutVisualItemOrder,
} from "./layout-grid-model";
import { cn } from "cn";
import { GripVertical, MoveDiagonal2 } from "lucide-react";

type Gesture = {
  id: string;
  mode: "move" | "resize";
  grabX: number;
  grabY: number;
  original: TaskLayoutPlacement;
  section: TaskLayoutSection;
};

type GridItemStyle = CSSProperties & {
  "--task-grid-column"?: string;
  "--task-grid-row"?: string;
  "--task-grid-min-height"?: string;
};

export type TaskLayoutGridProps = {
  section: TaskLayoutSection;
  renderItem: (id: string) => ReactNode;
  editing?: boolean;
  selectedId?: string;
  onSelect?: (id: string) => void;
  onChange?: (section: TaskLayoutSection) => void;
  onMoveToSection?: (id: string, targetSectionId: string) => void;
};

export function TaskLayoutGrid({
  section,
  renderItem,
  editing = false,
  selectedId,
  onSelect,
  onChange,
  onMoveToSection,
}: TaskLayoutGridProps) {
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const draft = useRef<TaskLayoutSection | null>(null);
  const dropTarget = useRef<HTMLElement | null>(null);
  const [preview, setPreview] = useState<TaskLayoutSection | null>(null);
  const [ghost, setGhost] = useState<CSSProperties | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    setWidth(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const narrow = width < 560;
  const visible = section;
  const placements = initialLayoutPlacements(visible);
  const explicit = editing || !!section.placements;
  const canArrange = editing && !!onChange && !narrow;
  const gap = section.placements ? layoutGridGap : 16;
  const readRows = () =>
    grid.current
      ? getComputedStyle(grid.current)
          .gridTemplateRows.split(" ")
          .map(Number.parseFloat)
          .filter(Number.isFinite)
      : [];
  const clearDropTarget = () => {
    dropTarget.current?.removeAttribute("data-task-layout-drop-active");
    dropTarget.current = null;
  };
  const cancel = () => {
    gesture.current = null;
    draft.current = null;
    setPreview(null);
    setActiveId(null);
    setGhost(null);
    clearDropTarget();
  };
  const begin = (event: PointerEvent<HTMLElement>, id: string, mode: Gesture["mode"]) => {
    if (!canArrange || event.button !== 0 || !grid.current) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect?.(id);
    setActiveId(id);
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rows = readRows();
    const rect = grid.current.getBoundingClientRect();
    const placement = placements[id]!;
    const originRow = mode === "move" ? placement.y : placement.y + placement.h;
    const originColumn = mode === "move" ? placement.x : placement.x + placement.w;
    const columnWidth = (rect.width + gap) / 12;
    gesture.current = {
      id,
      mode,
      grabX: event.clientX - rect.left - originColumn * columnWidth,
      grabY: event.clientY - rect.top - layoutRowOffset(rows, originRow, gap),
      original: placements[id]!,
      section,
    };
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active || !grid.current) return;
    if (narrow) {
      cancel();
      return;
    }
    const target =
      onMoveToSection && active.mode === "move"
        ? document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest<HTMLElement>("[data-task-layout-section]")
        : null;
    clearDropTarget();
    if (target && target.getAttribute("data-task-layout-section") !== section.id) {
      target.setAttribute("data-task-layout-drop-active", "");
      dropTarget.current = target;
      setGhost(null);
      setPreview(null);
      draft.current = null;
      return;
    }
    const rect = grid.current.getBoundingClientRect();
    const rows = readRows();
    const columnWidth = (rect.width + gap) / 12;
    const targetColumn = Math.round((event.clientX - rect.left - active.grabX) / columnWidth);
    const targetRow = layoutNearestRow(rows, event.clientY - rect.top - active.grabY, gap);
    const original = active.original;
    const next =
      active.mode === "move"
        ? { ...original, x: targetColumn, y: targetRow }
        : {
            ...original,
            w: Math.min(12 - original.x, targetColumn - original.x),
            h: targetRow - original.y,
          };
    const result = changeLayoutPlacement(active.section, active.id, next);
    draft.current = result;
    setPreview(result);
    const destination = result.placements![active.id]!;
    const top = layoutRowOffset(rows, destination.y, gap);
    const contentHeight =
      event.currentTarget.firstElementChild?.getBoundingClientRect().height ?? 0;
    const minimumHeight = destination.h * layoutGridRowHeight + (destination.h - 1) * layoutGridGap;
    const ghostStyle: CSSProperties & Record<`--task-ghost-${string}`, string> = {
      "--task-ghost-left": `${destination.x * columnWidth}px`,
      "--task-ghost-top": `${top}px`,
      "--task-ghost-width": `${destination.w * columnWidth - gap}px`,
      "--task-ghost-height": `${Math.max(contentHeight, minimumHeight)}px`,
    };
    setGhost(ghostStyle);
  };
  const finish = () => {
    const result = draft.current;
    const targetSection = dropTarget.current?.getAttribute("data-task-layout-section");
    const active = gesture.current;
    cancel();
    if (narrow) return;
    if (targetSection && active && onMoveToSection) {
      onMoveToSection(active.id, targetSection);
      return;
    }
    if (result) onChange?.(result);
  };
  const itemStyle = (placement: TaskLayoutPlacement): GridItemStyle => {
    if (!explicit) return {};
    return {
      "--task-grid-column": narrow ? "auto" : `${placement.x + 1} / span ${placement.w}`,
      "--task-grid-row": narrow ? "auto" : `${placement.y + 1} / span ${placement.h}`,
      "--task-grid-min-height": section.placements
        ? `${placement.h * layoutGridRowHeight + (placement.h - 1) * layoutGridGap}px`
        : "0px",
    };
  };
  const positionClass = explicit
    ? "col-(--task-grid-column) row-(--task-grid-row) min-h-(--task-grid-min-height)"
    : undefined;
  let columns: 1 | 2 | 12 = section.columns;
  if (explicit) columns = 12;
  if (narrow) columns = 1;
  const gridStyle: CSSProperties & {
    "--task-grid-columns": string;
    "--task-grid-auto-rows": string;
    "--task-grid-registration": string;
    "--task-grid-registration-size": string;
  } = {
    "--task-grid-columns": `repeat(${columns}, minmax(0, 1fr))`,
    "--task-grid-auto-rows": "minmax(2rem, auto)",
    "--task-grid-registration":
      // oxlint-disable-next-line shadcn/no-inline-styles -- Registration dots use only the existing theme token at low opacity.
      "radial-gradient(circle, color-mix(in oklab, var(--muted-foreground) 14%, transparent) 1px, transparent 1px)",
    "--task-grid-registration-size": "1rem 1rem",
  };

  return (
    <div
      ref={root}
      className={cn(
        "min-w-0 rounded-md data-[task-layout-drop-active]:bg-primary/5 data-[task-layout-drop-active]:outline-2 data-[task-layout-drop-active]:outline-primary",
        editing && section.items.length === 0 && "min-h-16",
      )}
      data-task-layout-section={editing ? section.id : undefined}
    >
      {editing && narrow && (
        <p className="mb-2 text-xs text-muted-foreground">
          Widen the sheet to move or resize blocks.
        </p>
      )}
      {canArrange && (
        <p className="sr-only">
          Drag a block to move it. Use arrow keys to move; Shift and arrow keys resize. Escape
          cancels a drag.
        </p>
      )}
      <div
        ref={grid}
        className={cn(
          "relative grid min-w-0 grid-cols-(--task-grid-columns) items-start",
          section.placements ? "auto-rows-(--task-grid-auto-rows) gap-2" : "gap-4",
          editing && "bg-(image:--task-grid-registration) bg-size-(--task-grid-registration-size)",
        )}
        style={gridStyle}
      >
        {activeId && preview && ghost && !narrow && (
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute top-(--task-ghost-top) left-(--task-ghost-left) z-10 h-(--task-ghost-height) w-(--task-ghost-width) rounded-lg border-2 border-dashed border-primary bg-primary/10",
            )}
            // oxlint-disable-next-line shadcn/no-inline-styles -- The ghost uses only CSS variables for measured runtime bounds.
            style={ghost}
          />
        )}
        {(narrow ? layoutVisualItemOrder(visible) : visible.items).map((id) => {
          const content = renderItem(id);
          if (!editing && (content === null || content === undefined || content === false))
            return null;
          return (
            <div
              key={id}
              className={cn(
                "relative min-w-0 empty:hidden",
                positionClass,
                editing &&
                  "group/layout-block rounded-md bg-surface outline outline-1 outline-transparent",
                canArrange &&
                  "cursor-grab touch-none focus-visible:outline-2 focus-visible:outline-ring",
                editing &&
                  (selectedId === id
                    ? "outline-2 outline-primary focus-within:outline-primary hover:outline-primary"
                    : "focus-within:outline-border hover:outline-border"),
                activeId === id && "cursor-grabbing opacity-40",
              )}
              // oxlint-disable-next-line shadcn/no-inline-styles -- The helper supplies only CSS variables for runtime snapped position and minimum height.
              style={itemStyle(placements[id]!)}
              tabIndex={canArrange ? 0 : undefined}
              role={canArrange ? "group" : undefined}
              aria-label={canArrange ? `Arrange ${id}` : undefined}
              onClick={editing ? () => onSelect?.(id) : undefined}
              onPointerDown={canArrange ? (event) => begin(event, id, "move") : undefined}
              onPointerMove={move}
              onPointerUp={finish}
              onPointerCancel={cancel}
              onLostPointerCapture={cancel}
              onKeyDown={(event) => {
                if (!canArrange || event.target !== event.currentTarget) return;
                if (event.key === "Escape") {
                  cancel();
                  return;
                }
                const direction = {
                  ArrowLeft: [-1, 0],
                  ArrowRight: [1, 0],
                  ArrowUp: [0, -1],
                  ArrowDown: [0, 1],
                }[event.key];
                if (!direction) return;
                event.preventDefault();
                onSelect?.(id);
                const placement = placements[id]!;
                onChange(
                  changeLayoutPlacement(
                    section,
                    id,
                    event.shiftKey
                      ? {
                          ...placement,
                          w: Math.min(12 - placement.x, placement.w + direction[0]!),
                          h: placement.h + direction[1]!,
                        }
                      : {
                          ...placement,
                          x: placement.x + direction[0]!,
                          y: placement.y + direction[1]!,
                        },
                  ),
                );
              }}
            >
              {editing ? (
                <div inert className="pointer-events-none min-w-0 select-none">
                  {content}
                </div>
              ) : (
                content
              )}
              {canArrange && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute top-1/2 -left-2 z-10 flex h-4 w-2 -translate-y-1/2 items-center justify-center rounded-sm bg-surface text-muted-foreground opacity-0 transition-opacity group-focus-within/layout-block:opacity-100 group-hover/layout-block:opacity-100 motion-reduce:transition-none",
                    selectedId === id && "opacity-100",
                  )}
                >
                  <GripVertical className="h-4 w-2" />
                </span>
              )}
              {canArrange && (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={`Resize ${id}`}
                  title="Drag to resize; use arrow keys"
                  className={cn(
                    "pointer-events-none absolute -right-2 -bottom-2 z-20 flex size-2 cursor-se-resize touch-none items-center justify-center rounded-sm bg-surface text-muted-foreground opacity-0 transition-opacity group-focus-within/layout-block:pointer-events-auto group-focus-within/layout-block:opacity-100 group-hover/layout-block:pointer-events-auto group-hover/layout-block:opacity-100 before:absolute before:right-0 before:bottom-0 before:size-6 focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none",
                    selectedId === id && "pointer-events-auto opacity-100",
                  )}
                  onPointerDown={(event) => begin(event, id, "resize")}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      cancel();
                      return;
                    }
                    const direction = {
                      ArrowLeft: [-1, 0],
                      ArrowRight: [1, 0],
                      ArrowUp: [0, -1],
                      ArrowDown: [0, 1],
                    }[event.key];
                    if (!direction) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const placement = placements[id]!;
                    onChange(
                      changeLayoutPlacement(section, id, {
                        ...placement,
                        w: Math.min(12 - placement.x, placement.w + direction[0]!),
                        h: placement.h + direction[1]!,
                      }),
                    );
                  }}
                >
                  <MoveDiagonal2 className="size-2" aria-hidden="true" />
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
