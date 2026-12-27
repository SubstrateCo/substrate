import type { TableColumn } from "@substrate/contracts/tables/input";

import {
  relationshipNodeWidth,
  tableRelationshipGraph,
  type RelationshipTable,
} from "./relationships-model";
import { expect, test } from "bun:test";

const table = (entityId: string, name: string, columns: TableColumn[] = []): RelationshipTable => ({
  entityId,
  name,
  description: "",
  columns,
});

const reference = (
  id: string,
  name: string,
  targetTableId: string,
  overrides: Partial<Extract<TableColumn, { type: "record" }>> = {},
): Extract<TableColumn, { type: "record" }> => ({
  id,
  name,
  type: "record",
  types: ["table_row"],
  multiple: false,
  targetTableId,
  ...overrides,
});

test("parallel named fields retain separate handles, reverse labels and multiplicity", () => {
  const graph = tableRelationshipGraph([
    table("work", "Work", [
      reference("client", "Client", "companies", { inverseName: "Client work" }),
      reference("partners", "Partners", "companies", { multiple: true }),
    ]),
    table("companies", "Companies"),
  ]);
  expect(graph.edges.map((edge) => ({ name: edge.name, multiple: edge.multiple }))).toEqual([
    { name: "Work · Client", multiple: false },
    { name: "Work · Partners", multiple: true },
  ]);
  expect(new Set(graph.edges.map((edge) => edge.sourceHandle)).size).toBe(2);
  expect(new Set(graph.edges.map((edge) => edge.targetHandle)).size).toBe(2);
  expect(graph.nodes.find((node) => node.id === "companies")?.rows).toMatchObject([
    { name: "Client work", direction: "target", multiple: true, dataType: "Work" },
    { name: "Work · Partners", detail: "Reverse of Work · Partners", direction: "target" },
  ]);
  expect(graph.nodes.find((node) => node.id === "work")?.rows.map((row) => row.dataType)).toEqual([
    "Companies",
    "Companies",
  ]);
});

test("inaccessible exact targets and retired fields create no labels, nodes or edges", () => {
  const graph = tableRelationshipGraph([
    table("work", "Work", [
      reference("hidden", "Confidential project", "hidden-target"),
      reference("retired", "Old parent", "work", { retired: true }),
      { id: "text", name: "Notes", type: "text", multiline: false },
    ]),
  ]);
  expect(graph.edges).toEqual([]);
  expect(graph.nodes.map((node) => ({ id: node.id, rows: node.rows }))).toEqual([
    { id: "work", rows: [] },
  ]);
});

test("two sources sharing a target sit on the same side of it", () => {
  const graph = tableRelationshipGraph([
    table("a", "A", [reference("ab", "B", "b")]),
    table("c", "C", [reference("cb", "B", "b")]),
    table("b", "B"),
  ]);
  expect(graph.edges.map((edge) => [edge.source, edge.target])).toEqual([
    ["a", "b"],
    ["c", "b"],
  ]);
  expect(graph.edges.every((edge) => edge.loopBottom === undefined)).toBe(true);
  expect(graph.nodes.find((node) => node.id === "a")!.position.x).toBe(
    graph.nodes.find((node) => node.id === "c")!.position.x,
  );
});

test("self references use separate reverse rows and outside lanes below the whole node", () => {
  const graph = tableRelationshipGraph([
    table("people", "People", [
      reference("manager", "Manager", "people", { inverseName: "Reports" }),
      reference("mentor", "Mentor", "people"),
    ]),
  ]);
  const node = graph.nodes[0]!;
  expect(node.rows.map((row) => row.name)).toEqual([
    "Manager",
    "Reports",
    "Mentor",
    "People · Mentor",
  ]);
  expect(graph.edges[0]!.loopBottom).toBeGreaterThan(node.position.y + node.height);
  expect(graph.edges[1]!.loopBottom).toBeGreaterThan(graph.edges[0]!.loopBottom!);
  expect(graph.edges[0]!.sourceHandle).not.toBe(graph.edges[0]!.targetHandle);
});

test("cycles, disconnected tables and tall nodes are laid out without overlap", () => {
  const graph = tableRelationshipGraph([
    table("a", "A", [reference("b", "B", "b"), reference("c", "C", "c")]),
    table("b", "B", [reference("a", "A", "a")]),
    table("c", "C", [reference("b", "B", "b")]),
    table("d", "Disconnected"),
  ]);
  expect(graph.nodes.map((node) => node.id).sort()).toEqual(["a", "b", "c", "d"]);
  for (const [index, node] of graph.nodes.entries()) {
    for (const other of graph.nodes.slice(index + 1)) {
      const separated =
        node.position.x + relationshipNodeWidth <= other.position.x ||
        other.position.x + relationshipNodeWidth <= node.position.x ||
        node.position.y + node.height < other.position.y ||
        other.position.y + other.height < node.position.y;
      expect(separated).toBe(true);
    }
  }
});

test("polymorphic record fields point to shared record-type nodes, not invented tables", () => {
  const graph = tableRelationshipGraph([
    table("work", "Work", [
      {
        id: "context",
        name: "Context",
        type: "record",
        types: ["task", "project"],
        multiple: true,
      },
      { id: "task", name: "Task", type: "record", types: ["task"], multiple: false },
    ]),
  ]);
  expect(graph.edges.map((edge) => edge.target)).toEqual([
    "type:task",
    "type:project",
    "type:task",
  ]);
  expect(graph.nodes.find((node) => node.id === "work")?.rows.map((row) => row.dataType)).toEqual([
    "Task",
    "Project",
    "Task",
  ]);
  expect(graph.nodes.find((node) => node.id === "type:task")).toMatchObject({
    recordType: "task",
    rows: [{ direction: "target" }, { direction: "target" }],
  });
  expect(graph.nodes.filter((node) => node.tableId).map((node) => node.id)).toEqual(["work"]);
});
