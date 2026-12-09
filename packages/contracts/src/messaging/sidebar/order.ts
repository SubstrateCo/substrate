/** A conversation's place in one person's sidebar section. */
export type SidebarOrdered = { id: string; sidebarSortKey: string | null };

// A key is the fraction after "0." in base 62, without trailing zeros. Keys compare by code unit.
const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** A fraction between `a` and `b`, where "" is zero and null is one. `a` is below `b`. */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // Keep the digits that both share, and find the midpoint of the rest.
    let shared = 0;
    while ((a[shared] ?? digits[0]) === b[shared]) shared++;
    if (shared) return b.slice(0, shared) + midpoint(a.slice(shared), b.slice(shared));
  }
  const low = a ? digits.indexOf(a[0]!) : 0;
  const high = b === null ? digits.length : digits.indexOf(b[0]!);
  if (high - low > 1) return digits[Math.round((low + high) / 2)]!;
  // No digit fits between them: use b's first digit when b is longer, or extend a.
  if (b && b.length > 1) return b[0]!;
  return digits[low]! + midpoint(a.slice(1), null);
}

/** `count` keys in order between `lower` and `upper`, kept short by halving the range. */
function keysBetween(lower: string | null, upper: string | null, count: number): string[] {
  if (count <= 0) return [];
  const middle = midpoint(lower ?? "", upper);
  const below = Math.floor((count - 1) / 2);
  return [
    ...keysBetween(lower, middle, below),
    middle,
    ...keysBetween(middle, upper, count - 1 - below),
  ];
}

/**
 * Sidebar order inside a section: keyed conversations by key in code-unit order, then unkeyed
 * ones. The sort is stable, so unkeyed conversations keep the order of the list, which is by
 * creation time.
 */
export function compareSidebarOrder(a: SidebarOrdered, b: SidebarOrdered) {
  const [x, y] = [a.sidebarSortKey, b.sidebarSortKey];
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return x < y ? -1 : 1;
}

/**
 * The new keys that place `movedId` right after `afterId`, or first when `afterId` is null.
 * `rows` is the section in sidebar order. Usually only the moved conversation gets a key. Unkeyed
 * conversations above the new place get keys first, so they keep their place. When two keys are
 * equal, as after two moves at the same time, the whole section gets new keys. Returns undefined
 * when `afterId` is not in the section.
 */
export function placeInSidebarOrder(
  rows: readonly SidebarOrdered[],
  movedId: string,
  afterId: string | null,
): Map<string, string> | undefined {
  const list = rows.filter((row) => row.id !== movedId);
  const at = afterId === null ? 0 : list.findIndex((row) => row.id === afterId) + 1;
  if (afterId !== null && at === 0) return undefined;
  const keys = new Map<string, string>();
  const firstUnkeyed = list.findIndex((row) => row.sidebarSortKey === null);
  if (firstUnkeyed !== -1 && firstUnkeyed < at) {
    const previous = firstUnkeyed ? list[firstUnkeyed - 1]!.sidebarSortKey : null;
    keysBetween(previous, null, at - firstUnkeyed).forEach((key, index) =>
      keys.set(list[firstUnkeyed + index]!.id, key),
    );
  }
  const keyAt = (index: number) =>
    index < list.length ? (keys.get(list[index]!.id) ?? list[index]!.sidebarSortKey) : null;
  const lower = at ? keyAt(at - 1) : null;
  const upper = keyAt(at);
  if (lower !== null && upper !== null && lower >= upper) {
    const order = [
      ...list.slice(0, at).map((row) => row.id),
      movedId,
      ...list.slice(at).map((row) => row.id),
    ];
    const fresh = keysBetween(null, null, order.length);
    return new Map(order.map((id, index) => [id, fresh[index]!]));
  }
  keys.set(movedId, midpoint(lower ?? "", upper));
  return keys;
}
