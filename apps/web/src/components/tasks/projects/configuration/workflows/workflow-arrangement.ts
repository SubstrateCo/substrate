import type { Lifecycle } from "@substrate/contracts/objects/variants";
import { taskStatusValues } from "@substrate/contracts/tasks";

type WorkflowPositions = Record<string, { x: number; y: number }>;

export function arrangeWorkflowGraph(lifecycle: Lifecycle) {
  const states = new Map(lifecycle.states.map((state) => [state.id, state]));
  const outgoing = new Map<string, string[]>(lifecycle.states.map((state) => [state.id, []]));
  for (const { from, to } of lifecycle.transitions ?? []) {
    if (states.has(to)) outgoing.get(from)?.push(to);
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
  // Tarjan emits sinks first. Walk backwards so every predecessor has placed its cards.
  const columns = new Map<string, number>();
  for (const members of components.reverse()) {
    const start = Math.max(...members.map((id) => columns.get(id) ?? 0));
    for (const id of members) {
      for (const next of outgoing.get(id)!) {
        columns.set(next, Math.max(columns.get(next) ?? 0, start + members.length));
      }
    }
    // Internal edges stay within the component's reserved columns.
    members.forEach((id, offset) => columns.set(id, start + offset));
  }
  const rows = new Map<number, number>();
  const positions: WorkflowPositions = {};
  for (const id of order) {
    const rank =
      lifecycle.transitions === undefined
        ? Math.max(
            0,
            taskStatusValues.findIndex((category) => category === states.get(id)!.category),
          )
        : columns.get(id)!;
    const row = rows.get(rank) ?? 0;
    rows.set(rank, row + 1);
    // Cards are 224px wide. Reserve 160px height for wrapped metadata and
    // required fields, plus a 48px routing corridor between rows.
    positions[id] = { x: rank * 352, y: row * 208 };
  }
  return positions;
}
