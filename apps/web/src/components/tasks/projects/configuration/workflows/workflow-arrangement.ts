import type { Lifecycle } from "@substrate/contracts/objects/variants";
import { taskStatusValues } from "@substrate/contracts/tasks";

type WorkflowPositions = Record<string, { x: number; y: number }>;

export function arrangeWorkflowGraph(lifecycle: Lifecycle) {
  const states = new Map(lifecycle.states.map((state) => [state.id, state]));
  const outgoing = new Map<string, string[]>(lifecycle.states.map((state) => [state.id, []]));
  for (const edge of lifecycle.transitions ?? []) {
    if (states.has(edge.from) && states.has(edge.to)) outgoing.get(edge.from)!.push(edge.to);
  }
  const order = lifecycle.states.map((state) => state.id);
  const initial = order.indexOf(lifecycle.initialStateId);
  if (initial > 0) order.unshift(...order.splice(initial, 1));

  // Collapse strongly connected components before assigning DAG columns.
  const indices = new Map<string, number>();
  const lows = new Map<string, number>();
  const stack: string[] = [];
  const active = new Set<string>();
  const components: string[][] = [];
  function visit(id: string) {
    indices.set(id, indices.size);
    lows.set(id, indices.get(id)!);
    stack.push(id);
    active.add(id);
    for (const next of outgoing.get(id)!) {
      if (!indices.has(next)) {
        visit(next);
        lows.set(id, Math.min(lows.get(id)!, lows.get(next)!));
      } else if (active.has(next)) {
        lows.set(id, Math.min(lows.get(id)!, indices.get(next)!));
      }
    }
    if (lows.get(id) !== indices.get(id)) return;
    const members: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      active.delete(member);
      members.push(member);
    } while (member !== id);
    components.push(members.sort((a, b) => indices.get(a)! - indices.get(b)!));
  }
  for (const id of order) if (!indices.has(id)) visit(id);
  const owner = new Map(
    components.flatMap((members, index) => members.map((id) => [id, index] as const)),
  );
  const columns = new Map<number, number>();
  function column(index: number): number {
    const existing = columns.get(index);
    if (existing !== undefined) return existing;
    let result = 0;
    for (const edge of lifecycle.transitions ?? []) {
      const from = owner.get(edge.from);
      if (owner.get(edge.to) !== index || from === undefined || from === index) continue;
      result = Math.max(result, column(from) + components[from]!.length);
    }
    columns.set(index, result);
    return result;
  }
  const rows = new Map<number, number>();
  const positions: WorkflowPositions = {};
  for (const id of order) {
    const component = owner.get(id)!;
    const rank =
      lifecycle.transitions === undefined
        ? Math.max(
            0,
            taskStatusValues.findIndex((category) => category === states.get(id)!.category),
          )
        : column(component) + components[component]!.indexOf(id);
    const row = rows.get(rank) ?? 0;
    rows.set(rank, row + 1);
    // Cards are 224px wide. Reserve 160px height for wrapped metadata and
    // required fields, plus a 48px routing corridor between rows.
    positions[id] = { x: rank * 352, y: row * 208 };
  }
  return positions;
}
