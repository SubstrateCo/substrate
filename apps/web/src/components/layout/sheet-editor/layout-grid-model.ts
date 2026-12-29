export type LayoutPlacement = { x: number; y: number; w: number; h: number };
export type LayoutSection = {
  id: string;
  columns: 1 | 2;
  items: readonly string[];
  placements?: LayoutPlacements | undefined;
};

const layoutGridColumns = 12;
export const layoutGridRowHeight = 32;
export const layoutGridGap = 8;

export type LayoutPlacements = Record<string, LayoutPlacement>;

export function layoutVisualItemOrder(section: LayoutSection): string[] {
  const placements = initialLayoutPlacements(section);
  return section.items.toSorted(
    (a, b) => placements[a]!.y - placements[b]!.y || placements[a]!.x - placements[b]!.x,
  );
}

export function layoutRowOffset(rows: readonly number[], row: number, gap: number) {
  return (
    rows.slice(0, row).reduce((total, height) => total + height + gap, 0) +
    Math.max(0, row - rows.length) * (layoutGridRowHeight + gap)
  );
}

export function layoutNearestRow(rows: readonly number[], offset: number, gap: number) {
  let start = 0;
  for (let row = 0; row < rows.length; row++) {
    const step = rows[row]! + gap;
    if (offset < start + step) return row + (offset - start > step / 2 ? 1 : 0);
    start += step;
  }
  return rows.length + Math.max(0, Math.round((offset - start) / (layoutGridRowHeight + gap)));
}

export function initialLayoutPlacements(section: LayoutSection): LayoutPlacements {
  const width = layoutGridColumns / section.columns;
  const placements: LayoutPlacements = {};
  section.items.forEach((id, index) => {
    placements[id] = section.placements?.[id] ?? {
      x: (index % section.columns) * width,
      y: Math.floor(index / section.columns),
      w: width,
      h: 1,
    };
  });
  return reflowLayoutPlacements(section.items, placements);
}

function overlaps(a: LayoutPlacement, b: LayoutPlacement) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function snap(placement: LayoutPlacement): LayoutPlacement {
  const w = Math.max(1, Math.min(12, Math.round(placement.w)));
  return {
    x: Math.max(0, Math.min(12 - w, Math.round(placement.x))),
    y: Math.max(0, Math.round(placement.y)),
    w,
    h: Math.max(1, Math.min(100, Math.round(placement.h))),
  };
}

/** The active block wins its destination; other blocks move down in item order. */
export function reflowLayoutPlacements(
  items: readonly string[],
  placements: LayoutPlacements,
  activeId?: string,
) {
  const result: LayoutPlacements = {};
  const order =
    activeId && items.includes(activeId)
      ? [activeId, ...items.filter((id) => id !== activeId)]
      : items;
  for (const id of order) {
    const placement = snap(placements[id] ?? { x: 0, y: 0, w: 12, h: 1 });
    let collision = Object.values(result).find((other) => overlaps(placement, other));
    while (collision) {
      placement.y = collision.y + collision.h;
      collision = Object.values(result).find((other) => overlaps(placement, other));
    }
    result[id] = placement;
  }
  return result;
}

export function changeLayoutPlacement<S extends LayoutSection>(
  section: S,
  id: string,
  placement: LayoutPlacement,
): S {
  if (!section.items.includes(id)) return section;
  return {
    ...section,
    placements: reflowLayoutPlacements(
      section.items,
      { ...initialLayoutPlacements(section), [id]: placement },
      id,
    ),
  };
}
