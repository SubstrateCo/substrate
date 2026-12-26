import { recordTypes } from "@substrate/contracts/records";
import type { TableColumn } from "@substrate/contracts/tables/input";

export type RelationshipTable = {
  entityId: string;
  name: string;
  description: string;
  columns: TableColumn[];
};

export type RelationshipRow = {
  id: string;
  name: string;
  detail: string;
  dataType: string;
  direction: "source" | "target";
  multiple: boolean;
};

export type RelationshipNode = {
  id: string;
  name: string;
  description: string;
  tableId?: string;
  recordType?: string;
  rows: RelationshipRow[];
  position: { x: number; y: number };
  height: number;
};

export type Relationship = {
  id: string;
  source: string;
  target: string;
  sourceHandle: string;
  targetHandle: string;
  name: string;
  multiple: boolean;
  loopBottom?: number;
  lane: number;
};

export const relationshipNodeWidth = 208;
const relationshipHeaderHeight = 38;
const relationshipRowHeight = 28;
export function stackRelationshipType(row: RelationshipRow) {
  return row.name.length + row.dataType.length > 26;
}

/** One edge per named field and target. Reverse rows describe the same relation, not a second edge. */
export function tableRelationshipGraph(tables: RelationshipTable[]) {
  const nodes = new Map<string, RelationshipNode>();
  const edges: Relationship[] = [];
  for (const table of [...tables].sort(
    (a, b) => a.name.localeCompare(b.name) || a.entityId.localeCompare(b.entityId),
  )) {
    nodes.set(table.entityId, {
      id: table.entityId,
      tableId: table.entityId,
      name: table.name,
      description: table.description,
      rows: [],
      position: { x: 0, y: 0 },
      height: 0,
    });
  }
  for (const table of tables) {
    const source = nodes.get(table.entityId)!;
    for (const column of table.columns) {
      if (column.type !== "record" || column.retired) continue;
      // Never invent a placeholder for an exact target missing from the accessible set.
      let targets: { id: string; name: string }[];
      if (column.targetTableId) {
        const target = nodes.get(column.targetTableId);
        targets = target ? [target] : [];
      } else {
        targets = column.types.flatMap((type) =>
          type === "table_row"
            ? []
            : [{ id: `type:${type}`, name: type === "actor" ? "People" : recordTypes[type].label }],
        );
      }
      for (const { id: targetId, name } of targets) {
        if (!nodes.has(targetId)) {
          nodes.set(targetId, {
            id: targetId,
            name,
            description: "Record type",
            recordType: targetId.slice(5),
            rows: [],
            position: { x: 0, y: 0 },
            height: 0,
          });
        }
        const target = nodes.get(targetId)!;
        const id = JSON.stringify([table.entityId, column.id, targetId]);
        const sourceHandle = `${id}:source`;
        const targetHandle = `${id}:target`;
        source.rows.push({
          id: sourceHandle,
          name: column.name,
          detail: column.description || column.name,
          dataType: target.name,
          direction: "source",
          multiple: column.multiple,
        });
        target.rows.push({
          id: targetHandle,
          name: column.inverseName?.trim() || `${table.name} · ${column.name}`,
          detail: `Reverse of ${table.name} · ${column.name}`,
          dataType: table.name,
          direction: "target",
          multiple: true,
        });
        edges.push({
          id,
          source: source.id,
          target: target.id,
          sourceHandle,
          targetHandle,
          name: `${table.name} · ${column.name}`,
          multiple: column.multiple,
          lane: 0,
        });
      }
    }
  }

  // Find connected components, then rank sources before their targets.
  const adjacent = new Map([...nodes.keys()].map((id) => [id, new Set<string>()]));
  for (const edge of edges) {
    adjacent.get(edge.source)!.add(edge.target);
    adjacent.get(edge.target)!.add(edge.source);
  }
  for (const node of nodes.values()) {
    node.height =
      relationshipHeaderHeight +
      Math.max(1, node.rows.length) * relationshipRowHeight +
      node.rows.filter(stackRelationshipType).length * 12;
  }
  const visited = new Set<string>();
  let componentTop = 0;
  const incoming = new Map([...nodes.keys()].map((id) => [id, 0]));
  for (const edge of edges) incoming.set(edge.target, incoming.get(edge.target)! + 1);
  const roots = [...nodes.keys()].sort((a, b) => incoming.get(a)! - incoming.get(b)!);
  for (const root of roots) {
    if (visited.has(root)) continue;
    const connected = [root];
    visited.add(root);
    for (const id of connected) {
      for (const neighbor of adjacent.get(id)!) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        connected.push(neighbor);
      }
    }
    const component = new Set(connected);
    const links = edges.filter((edge) => component.has(edge.source));
    const remaining = new Set(connected);
    const layers: string[][] = [];
    while (remaining.size) {
      const blocked = new Set(
        links.flatMap((edge) =>
          edge.source !== edge.target && remaining.has(edge.source) ? [edge.target] : [],
        ),
      );
      const layer = [...remaining].filter((id) => !blocked.has(id));
      // Break cycles deterministically; the return edge runs outside the cards.
      if (!layer.length) layer.push(remaining.values().next().value!);
      layers.push(layer);
      for (const id of layer) remaining.delete(id);
    }
    const gap = 48;
    const pitch = relationshipNodeWidth + 148;
    const heights = layers.map((layer) =>
      layer.reduce(
        (height, id) =>
          height +
          nodes.get(id)!.height +
          gap +
          links.filter((edge) => edge.source === id && edge.target === id).length * 30,
        -gap,
      ),
    );
    const componentHeight = Math.max(...heights);
    layers.forEach((layer, depth) => {
      let y = componentTop + (componentHeight - heights[depth]!) / 2;
      for (const id of layer) {
        const node = nodes.get(id)!;
        node.position = { x: depth * pitch, y };
        const loops = links.filter((edge) => edge.source === id && edge.target === id);
        loops.forEach((edge, index) => {
          edge.lane = index;
          edge.loopBottom = y + node.height + 24 + index * 30;
        });
        y += node.height + gap + loops.length * 30;
      }
    });
    let returnLane = 0;
    for (const edge of links) {
      if (edge.source === edge.target) continue;
      const source = nodes.get(edge.source)!;
      const target = nodes.get(edge.target)!;
      if (target.position.x - source.position.x === pitch) continue;
      edge.lane = returnLane++;
      edge.loopBottom = componentTop + componentHeight + 24 + edge.lane * 30;
    }
    componentTop += componentHeight + returnLane * 30 + gap;
  }
  const result = [...nodes.values()];
  const reach = 48;
  const right = Math.max(
    relationshipNodeWidth,
    ...result.map((node) => node.position.x + relationshipNodeWidth),
  );
  const bottom = Math.max(
    0,
    ...result.map((node) => node.position.y + node.height),
    ...edges.map((edge) => edge.loopBottom ?? 0),
  );
  return {
    nodes: result,
    edges,
    bounds: { x: -reach, y: 0, width: right + reach * 2, height: bottom },
  };
}
