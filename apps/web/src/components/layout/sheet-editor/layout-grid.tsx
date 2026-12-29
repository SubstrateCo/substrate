import {
  useEffectEvent,
  useLayoutEffect,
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
  type LayoutPlacement,
  type LayoutSection,
} from "./layout-grid-model";
import { easeOut, reducedMotion } from "@/components/motion/motion";
import { Pressable } from "@/components/ui/pressable";
import { cn } from "cn";
import { GripVertical } from "lucide-react";

const arrowDirections = new Map<string, readonly [number, number]>([
  ["ArrowLeft", [-1, 0]],
  ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]],
  ["ArrowDown", [0, 1]],
]);

export const sheetBlockType = "application/x-sheet-block";

type Gesture<S extends LayoutSection> = {
  id: string;
  pointerId: number;
  block: HTMLElement;
  startX: number;
  startY: number;
  rows: number[];
  columnWidth: number;
  follow?: () => void;
  destination?: string;
  draft?: S;
  mode: "move" | "resize";
  grabX: number;
  grabY: number;
  original: LayoutPlacement;
  section: S;
};

type GridItemStyle = CSSProperties & {
  "--task-grid-column"?: string;
  "--task-grid-row"?: string;
  "--task-grid-min-height"?: string;
};

export type SheetLayoutGridProps<S extends LayoutSection> = {
  section: S;
  renderItem: (id: string) => ReactNode;
  editing?: boolean;
  selectedId?: string;
  onSelect?: (id: string) => void;
  onChange?: (section: S) => void;
  onInsert?: (id: string, x: number, y: number) => void;
  onMoveToSection?: (id: string, targetSectionId: string) => void;
};

export function SheetLayoutGrid<S extends LayoutSection>({
  section,
  renderItem,
  editing = false,
  selectedId,
  onSelect,
  onChange,
  onInsert,
  onMoveToSection,
}: SheetLayoutGridProps<S>) {
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture<S> | null>(null);
  const dropTarget = useRef<HTMLElement | null>(null);
  const [preview, setPreview] = useState<S | null>(null);
  const [external, setExternal] = useState(false);
  const [drag, setDrag] = useState<{ id: string; mode: Gesture<S>["mode"] } | null>(null);
  const activeId = drag?.id;
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    setWidth(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const narrow = width < 560;
  const visible = preview ?? section;
  const placements = initialLayoutPlacements(visible);
  const explicit = editing || !!section.placements;
  const canArrange = editing && !!onChange && !narrow;
  const canSelect = editing && !!onSelect;
  const interactive = canArrange || canSelect;
  const blockRole = canArrange ? "group" : "button";
  const blockAction = canArrange ? "Arrange" : "Select";
  const insert = editing && !narrow ? onInsert : undefined;
  const gap = layoutGridGap;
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
  const before = useRef(new Map<HTMLElement, DOMRect>());
  const animations = useRef(new WeakMap<HTMLElement, Animation>());
  const settling = useRef<HTMLElement | null>(null);
  const capture = () => {
    if (!grid.current || reducedMotion()) return;
    for (const block of grid.current.querySelectorAll<HTMLElement>(":scope > [data-sheet-block]")) {
      before.current.set(block, block.getBoundingClientRect());
    }
  };
  useLayoutEffect(() => {
    const active = gesture.current;
    if (!active || drag?.mode !== "move" || reducedMotion()) return;
    const lift = active.block.animate([{ scale: "1" }, { scale: "1.01" }], {
      duration: 150,
      easing: easeOut(),
      fill: "forwards",
    });
    void lift.finished.catch(() => {});
    return () => lift.cancel();
  }, [drag]);
  useLayoutEffect(() => {
    const active = gesture.current;
    active?.follow?.();
    for (const [block, first] of before.current) {
      if (!block.isConnected || block === active?.block) continue;
      const last = block.getBoundingClientRect();
      if (first.left === last.left && first.top === last.top && block !== settling.current)
        continue;
      animations.current.get(block)?.cancel();
      const end = block.getBoundingClientRect();
      const dx = first.left - end.left;
      const dy = first.top - end.top;
      const settle = block === settling.current;
      const scale = settle && end.width ? first.width / end.width : 1;
      if (!dx && !dy && scale === 1) continue;
      const zIndex = settle ? "30" : "auto";
      const animation = block.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, zIndex },
          { transform: "none", zIndex },
        ],
        { duration: settle ? 150 : 140, easing: easeOut() },
      );
      // A new destination interrupts the previous animation.
      void animation.finished.catch(() => {});
      animations.current.set(block, animation);
    }
    before.current.clear();
    settling.current = null;
  });

  const cancel = () => {
    const active = gesture.current;
    if (!active) return;
    if (active.destination) {
      capture();
      settling.current = active.block;
      active.block.style.removeProperty("translate");
    }
    gesture.current = null;
    setPreview(null);
    setDrag(null);
    clearDropTarget();
  };
  const abort = useEffectEvent(cancel);
  const clearTarget = useEffectEvent(clearDropTarget);
  useLayoutEffect(() => {
    if (!canArrange) {
      abort();
      return;
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !gesture.current) return;
      event.preventDefault();
      event.stopPropagation();
      abort();
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", abort);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", abort);
      clearTarget();
    };
  }, [canArrange]);
  const begin = (event: PointerEvent<HTMLElement>, id: string, mode: Gesture<S>["mode"]) => {
    if (!canArrange || gesture.current) return;
    if (event.button !== 0 || !grid.current) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect?.(id);
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const rows = readRows();
    const rect = grid.current.getBoundingClientRect();
    const placement = placements[id]!;
    const originRow = mode === "move" ? placement.y : placement.y + placement.h;
    const originColumn = mode === "move" ? placement.x : placement.x + placement.w;
    const columnWidth = (rect.width + gap) / 12;
    const block = event.currentTarget.closest<HTMLElement>("[data-sheet-block]")!;
    animations.current.get(block)?.cancel();
    gesture.current = {
      id,
      block,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      rows,
      columnWidth,
      mode,
      grabX: event.clientX - rect.left - originColumn * columnWidth,
      grabY: event.clientY - rect.top - layoutRowOffset(rows, originRow, gap),
      original: placements[id]!,
      section,
    };
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointerId || !grid.current) return;
    if (!active.destination) {
      if (Math.hypot(event.clientX - active.startX, event.clientY - active.startY) < 4) return;
      setDrag({ id: active.id, mode: active.mode });
    }
    const rect = grid.current.getBoundingClientRect();
    const { rows, columnWidth, block } = active;
    const left = event.clientX - rect.left - active.grabX;
    const top = event.clientY - rect.top - active.grabY;
    const follow = () => {
      if (active.mode === "move") {
        block.style.translate = `${left - block.offsetLeft}px ${top - block.offsetTop}px`;
      }
    };
    active.follow = follow;
    const target =
      onMoveToSection && active.mode === "move"
        ? document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest<HTMLElement>("[data-task-layout-section]")
        : null;
    follow();
    clearDropTarget();
    if (target && target.getAttribute("data-task-layout-section") !== section.id) {
      target.setAttribute("data-task-layout-drop-active", "");
      dropTarget.current = target;
      if (active.destination !== "outside") {
        capture();
        active.destination = "outside";
        delete active.draft;
        setPreview(null);
      }
      return;
    }
    const targetColumn = Math.round(left / columnWidth);
    const targetRow = layoutNearestRow(rows, top, gap);
    const destination = `${targetColumn}:${targetRow}`;
    if (active.destination === destination) return;
    active.destination = destination;
    capture();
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
    active.draft = result;
    setPreview(result);
  };
  const finish = (event: PointerEvent<HTMLElement>) => {
    const targetSection = dropTarget.current?.getAttribute("data-task-layout-section");
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointerId) return;
    cancel();
    if (narrow) return;
    if (targetSection && onMoveToSection) {
      onMoveToSection(active.id, targetSection);
      return;
    }
    const next = active.draft?.placements?.[active.id];
    const { x, y, w, h } = active.original;
    if (active.draft && next && (next.x !== x || next.y !== y || next.w !== w || next.h !== h))
      onChange?.(active.draft);
  };
  const itemStyle = (placement: LayoutPlacement): GridItemStyle => {
    if (!explicit) return {};
    return {
      "--task-grid-column": narrow ? "auto" : `${placement.x + 1} / span ${placement.w}`,
      "--task-grid-row": narrow ? "auto" : `${placement.y + 1} / span ${placement.h}`,
      "--task-grid-min-height": `${placement.h * layoutGridRowHeight + (placement.h - 1) * gap}px`,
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
      data-task-layout-drop-active={external ? "" : undefined}
      onDragOver={(event) => {
        if (!insert || !event.dataTransfer.types.includes(sheetBlockType)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "copy";
        setExternal(true);
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setExternal(false);
      }}
      onDrop={(event) => {
        setExternal(false);
        if (!insert || !grid.current || !event.dataTransfer.types.includes(sheetBlockType)) return;
        event.preventDefault();
        event.stopPropagation();
        const id = event.dataTransfer.getData(sheetBlockType);
        if (!id) return;
        const rect = grid.current.getBoundingClientRect();
        const column = Math.floor((event.clientX - rect.left) / ((rect.width + gap) / 12));
        insert(
          id,
          Math.max(0, Math.min(11, column)),
          layoutNearestRow(readRows(), event.clientY - rect.top, gap),
        );
      }}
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
          explicit ? "auto-rows-(--task-grid-auto-rows) gap-2" : "gap-4",
          (activeId || external) &&
            "bg-(image:--task-grid-registration) bg-size-(--task-grid-registration-size)",
        )}
        style={gridStyle}
      >
        {activeId && preview && !narrow && (
          <div
            aria-hidden="true"
            className={cn(
              positionClass,
              "pointer-events-none absolute inset-0 rounded-lg border-2 border-dashed border-primary bg-primary/10",
            )}
            // oxlint-disable-next-line shadcn/no-inline-styles -- The ghost uses only CSS variables for measured runtime bounds.
            style={itemStyle(placements[activeId]!)}
          />
        )}
        {(narrow ? layoutVisualItemOrder(visible) : visible.items).map((id) => {
          const content = renderItem(id);
          if (!editing && (content === null || content === undefined || content === false))
            return null;
          return (
            <div
              key={id}
              data-sheet-block={editing ? id : undefined}
              className={cn(
                "relative min-w-0 empty:hidden",
                positionClass,
                editing &&
                  "group/layout-block rounded-md bg-surface outline outline-1 outline-transparent",
                canArrange && "pr-2 pl-6",
                canArrange && "cursor-grab touch-none",
                interactive && "focus-visible:outline-2 focus-visible:outline-ring",
                editing &&
                  (selectedId === id
                    ? "outline-2 outline-primary focus-within:outline-primary hover:outline-primary"
                    : "focus-within:outline-border hover:outline-border"),
                activeId === id && "pointer-events-none z-30 cursor-grabbing shadow-lg",
                canArrange &&
                  "origin-top-left motion-safe:transition-shadow motion-safe:duration-150",
              )}
              // oxlint-disable-next-line shadcn/no-inline-styles -- The helper supplies only CSS variables for runtime snapped position and minimum height.
              style={itemStyle(placements[id]!)}
              tabIndex={interactive ? 0 : undefined}
              role={interactive ? blockRole : undefined}
              aria-label={interactive ? `${blockAction} ${id}` : undefined}
              aria-pressed={canSelect && !canArrange ? selectedId === id : undefined}
              onClick={editing ? () => onSelect?.(id) : undefined}
              onPointerDown={canArrange ? (event) => begin(event, id, "move") : undefined}
              onPointerMove={move}
              onPointerUp={finish}
              onPointerCancel={(event) => {
                if (gesture.current?.pointerId === event.pointerId) cancel();
              }}
              onLostPointerCapture={(event) => {
                if (gesture.current?.pointerId === event.pointerId) cancel();
              }}
              onKeyDown={(event) => {
                if (gesture.current) return;
                if (canSelect && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  onSelect(id);
                  return;
                }
                if (!canArrange || event.target !== event.currentTarget) return;
                const direction = arrowDirections.get(event.key);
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
                          w: Math.min(12 - placement.x, placement.w + direction[0]),
                          h: placement.h + direction[1],
                        }
                      : {
                          ...placement,
                          x: placement.x + direction[0],
                          y: placement.y + direction[1],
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
                    "pointer-events-none absolute top-1/2 left-1 z-10 flex size-4 -translate-y-1/2 items-center justify-center text-muted-foreground opacity-0 group-focus-within/layout-block:opacity-100 group-hover/layout-block:opacity-100 any-pointer-coarse:opacity-100",
                    selectedId === id && "text-primary opacity-100",
                  )}
                >
                  <GripVertical className="size-4" />
                </span>
              )}
              {canArrange && (
                <span
                  className={cn(
                    "pointer-events-none absolute -right-1 -bottom-1 z-20 flex touch-none opacity-0 group-focus-within/layout-block:pointer-events-auto group-focus-within/layout-block:opacity-100 group-hover/layout-block:pointer-events-auto group-hover/layout-block:opacity-100 any-pointer-coarse:pointer-events-auto any-pointer-coarse:opacity-100",
                    selectedId === id && "pointer-events-auto opacity-100",
                    drag?.mode === "move" && "hidden",
                  )}
                >
                  <Pressable
                    aria-label={`Resize ${id}`}
                    title="Drag to resize; use arrow keys"
                    onPointerDown={(event) => begin(event, id, "resize")}
                    onKeyDown={(event) => {
                      if (gesture.current) return;
                      const direction = arrowDirections.get(event.key);
                      if (!direction) return;
                      event.preventDefault();
                      event.stopPropagation();
                      onSelect?.(id);
                      const placement = placements[id]!;
                      onChange(
                        changeLayoutPlacement(section, id, {
                          ...placement,
                          w: Math.min(12 - placement.x, placement.w + direction[0]),
                          h: placement.h + direction[1],
                        }),
                      );
                    }}
                  >
                    <span
                      className={cn(
                        "relative block size-2.5 cursor-se-resize rounded-xs border-2 bg-surface before:absolute before:-inset-2",
                        selectedId === id ? "border-primary" : "border-muted-foreground",
                      )}
                    />
                  </Pressable>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
