import type { JsonValue } from "../harness-runtime/mcp/tools.ts";
import { interfaceDefinition, type InterfaceDefinition } from "./definition.ts";
import { interfaceIssues } from "./validate.ts";
import { describe, expect, test } from "bun:test";

const tableId = "0193a5e0-0000-7000-8000-000000000001";

function definition(overrides: Partial<Record<"spec" | "scripts" | "network", JsonValue>> = {}) {
  return interfaceDefinition.parse({
    spec: {
      root: "page",
      state: { rows: [] },
      elements: {
        page: { type: "Stack", props: { gap: "lg" }, children: ["title", "count", "save"] },
        title: { type: "Heading", props: { text: "Pipeline", level: 1 } },
        count: { type: "Metric", props: { label: "Open", value: { $state: "/open" } } },
        save: {
          type: "Button",
          props: { label: "Refresh" },
          on: { press: { action: "reload" } },
        },
      },
    },
    scripts: {
      load: `const page = await substrate.query_table_rows({ tableId: "${tableId}" })\nreturn { open: page.items.length }`,
      actions: { reload: "return { open: 0 }" },
    },
    ...overrides,
  });
}

const paths = (value: InterfaceDefinition) => interfaceIssues(value).map((issue) => issue.path);

describe("interface definitions", () => {
  test("an image accepts a managed file source and bounded display options", () => {
    const value = definition();
    value.spec.elements.title = {
      type: "Image",
      props: {
        source: { fileRecordId: tableId },
        alt: "Release diagram",
        size: "sm",
        fit: "contain",
      },
      children: [],
    };
    expect(interfaceIssues(value)).toEqual([]);
    value.spec.elements.title.props = { source: { $state: "/image" }, alt: "" };
    expect(interfaceIssues(value)).toEqual([]);
  });

  test.each<{ props: Record<string, JsonValue>; field: string }>([
    { props: { alt: "Diagram" }, field: "source" },
    { props: { source: { fileRecordId: tableId } }, field: "alt" },
    { props: { source: { fileRecordId: "not-a-record" }, alt: "" }, field: "source" },
    { props: { source: "https://example.com/image.png", alt: "" }, field: "source" },
    { props: { source: { url: "http://example.com/image.png" }, alt: "" }, field: "source" },
    { props: { source: { url: "file:///image.png" }, alt: "" }, field: "source" },
    { props: { source: { url: "not a URL" }, alt: "" }, field: "source" },
    { props: { source: { url: "data:image/png;base64,AAAA" }, alt: "" }, field: "source" },
    { props: { source: { url: "https://127.0.0.1/image.png" }, alt: "" }, field: "source" },
    {
      props: { source: { url: "https://user:secret@example.com/image.png" }, alt: "" },
      field: "source",
    },
    { props: { source: { url: "https://example.com:444/image.png" }, alt: "" }, field: "source" },
    {
      props: { source: { fileRecordId: tableId, url: "https://example.com/image.png" }, alt: "" },
      field: "source",
    },
    {
      props: { source: { fileRecordId: tableId, organizationId: tableId }, alt: "" },
      field: "source",
    },
    { props: { source: { fileRecordId: tableId }, alt: "a".repeat(2001) }, field: "alt" },
    { props: { source: { fileRecordId: tableId }, alt: "", size: "huge" }, field: "size" },
    { props: { source: { fileRecordId: tableId }, alt: "", fit: "fill" }, field: "fit" },
    {
      props: { source: { fileRecordId: tableId }, alt: "", src: "https://example.com" },
      field: "src",
    },
    {
      props: { source: { fileRecordId: tableId }, alt: "", className: "w-full" },
      field: "className",
    },
  ])("an image rejects invalid or unsupported $field props", ({ props, field }) => {
    const value = definition();
    value.spec.elements.title = { type: "Image", props, children: [] };
    expect(paths(value)).toEqual([`spec.elements.title.props.${field}`]);
  });

  test("an image URL must name a declared network host", () => {
    const value = definition();
    value.spec.elements.title = {
      type: "Image",
      props: { source: { url: "https://images.example.com/diagram.png" }, alt: "Diagram" },
      children: [],
    };
    expect(paths(value)).toEqual(["spec.elements.title.props.source"]);
    value.network.hosts = ["images.example.com"];
    expect(interfaceIssues(value)).toEqual([]);
    value.network.hosts = ["*.example.com"];
    expect(interfaceIssues(value)).toEqual([]);
  });

  test("an image is a leaf and fires no events", () => {
    const value = definition();
    value.spec.elements.title = {
      type: "Image",
      props: { source: { fileRecordId: tableId }, alt: "" },
      children: ["count"],
      on: { press: { action: "reload" } },
    };
    value.spec.elements.page!.children = ["title", "save"];
    expect(paths(value)).toEqual(["spec.elements.title.children", "spec.elements.title.on.press"]);
  });

  test("a chart names palette colours, so a raw colour value is an issue", () => {
    const value = definition();
    const chart = (color: string) => ({
      type: "Chart",
      props: {
        type: "bar",
        rows: { $state: "/rows" },
        x: "week",
        series: [{ key: "won", label: "Won", color }],
        stack: "percent",
      },
      children: [],
    });
    value.spec.elements.title = chart("chart-3");
    expect(interfaceIssues(value)).toEqual([]);
    value.spec.elements.title = chart("#22c55e");
    expect(paths(value)).toEqual(["spec.elements.title.props.series"]);
  });

  test("chart category labels are optional, bounded text", () => {
    const value = definition();
    value.spec.elements.title = {
      type: "Chart",
      props: { type: "bar", rows: [], x: "day", series: [{ key: "total" }] },
      children: [],
    };
    expect(interfaceIssues(value)).toEqual([]);
    const props = value.spec.elements.title.props;
    props.xLabel = "Date";
    expect(interfaceIssues(value)).toEqual([]);
    for (const invalid of ["", 42, "a".repeat(201)]) {
      props.xLabel = invalid;
      expect(paths(value)).toEqual(["spec.elements.title.props.xLabel"]);
    }
  });

  test("an unknown component names the components that exist", () => {
    const value = definition();
    value.spec.elements.title = { ...value.spec.elements.title!, type: "Hero" };
    const [issue] = interfaceIssues(value);
    expect(issue.path).toBe("spec.elements.title.type");
    expect(issue.message).toContain("Stack");
  });

  test("a literal prop is checked against the component, while an expression is left to the renderer", () => {
    const value = definition();
    value.spec.elements.title!.props = { text: "Pipeline", level: 7 };
    value.spec.elements.count!.props = { label: "Open", value: { $state: "/open" }, color: "red" };
    expect(paths(value)).toEqual([
      "spec.elements.title.props.level",
      "spec.elements.count.props.color",
    ]);
  });

  test("a missing required prop is reported", () => {
    const value = definition();
    value.spec.elements.title!.props = {};
    expect(interfaceIssues(value)).toEqual([
      { path: "spec.elements.title.props.text", message: "Heading needs text." },
    ]);
  });

  test("an event bound to an action that no script defines is reported", () => {
    const value = definition();
    value.spec.elements.save!.on = { press: { action: "publish" } };
    expect(paths(value)).toEqual(["spec.elements.save.on.press"]);
  });

  test("an event the component does not fire is reported", () => {
    const value = definition();
    value.spec.elements.title!.on = { press: { action: "reload" } };
    expect(paths(value)).toEqual(["spec.elements.title.on.press"]);
  });

  test("an element outside the tree and an element with two parents are both reported", () => {
    const value = definition();
    value.spec.elements.orphan = { type: "Separator", props: {}, children: [] };
    value.spec.elements.page!.children = ["title", "count", "save", "title"];
    expect(paths(value).sort()).toEqual(["spec.elements.orphan", "spec.elements.title"]);
  });

  test("children on a component that takes none are reported", () => {
    const value = definition();
    value.spec.elements.title!.children = ["count"];
    value.spec.elements.page!.children = ["title", "save"];
    expect(paths(value)).toEqual(["spec.elements.title.children"]);
  });

  test("a tool outside the interface allowlist is refused with the allowed tools", () => {
    const value = definition({
      scripts: { load: "await substrate.delete_table_rows({})", actions: { reload: "return {}" } },
    });
    const [issue] = interfaceIssues(value);
    expect(issue.path).toBe("scripts.load");
    expect(issue.message).toContain("query_table_rows");
  });

  test("a web request needs its host in network.hosts", () => {
    const fetching = {
      load: 'const r = await http.fetch("https://api.example.com/x")\nreturn { open: 1 }',
      actions: { reload: "return {}" },
    };
    expect(paths(definition({ scripts: fetching }))).toEqual(["scripts.load"]);
    expect(
      paths(definition({ scripts: fetching, network: { hosts: ["api.example.com"] } })),
    ).toEqual([]);
  });

  test("network hosts refuse IP addresses and single-label names", () => {
    for (const host of ["127.0.0.1", "localhost", "http://example.com"])
      expect(
        interfaceDefinition.safeParse({ ...definition(), network: { hosts: [host] } }).success,
      ).toBe(false);
  });
});
