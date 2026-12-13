import "@/components/test-support";
import { waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";
import { rejects } from "node:assert/strict";

const started: string[] = [];
const loaded: string[] = [];
let finish: ((value: string) => void) | undefined;
let fail: ((error: Error) => void) | undefined;
await mock.module("./diagram-theme", () => ({
  readDiagramTheme: (dark: boolean) => ({ dark, fontFamily: "Geist Variable" }),
  diagramFont: async () => "@font-face{font-family:test}",
}));
Object.defineProperty(document, "fonts", { value: { load: async () => [] }, configurable: true });
await mock.module("@/components/workspace/lazy-surfaces", () => ({
  loadMermaidRenderer: async () => {
    loaded.push("mermaid");
    return {
      renderMermaid: (source: string) => {
        started.push(source);
        return new Promise<string>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        });
      },
    };
  },
  loadPlantUmlRenderer: async () => {
    loaded.push("plantuml");
    return {
      renderPlantUml: async (source: string) => {
        started.push(source);
        return "<svg/>";
      },
    };
  },
}));
const { renderDiagram } = await import("./render-diagram");

test("queued cancellation spends zero engine loads or layouts and a failed layout does not block the next diagram", async () => {
  const first = renderDiagram("first", "mermaid", false, new AbortController().signal);
  const cancelled = new AbortController();
  const second = renderDiagram("cancelled", "plantuml", false, cancelled.signal);
  const third = renderDiagram("third", "plantuml", false, new AbortController().signal);
  cancelled.abort();
  await waitFor(() => expect(started).toEqual(["first"]));
  fail?.(new Error("bad syntax"));
  await rejects(first, /bad syntax/);
  await rejects(second);
  expect((await third).startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
  expect(loaded).toEqual(["mermaid", "plantuml"]);
  expect(started).toEqual(["first", "third"]);
});

test("oversized or remote-dependent input loads no engine", async () => {
  loaded.length = 0;
  await rejects(
    renderDiagram("!include https://example.test", "plantuml", false, new AbortController().signal),
    /includes/,
  );
  await rejects(
    renderDiagram("a".repeat(12_001), "mermaid", false, new AbortController().signal),
    /large/,
  );
  expect(loaded).toEqual([]);
});

test("SVG results use an encoded image URL", async () => {
  const result = renderDiagram("image", "mermaid", false, new AbortController().signal);
  await waitFor(() => expect(started.at(-1)).toBe("image"));
  finish?.("<svg><text>A &amp; B</text></svg>");
  const url = await result;
  expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
  const image = new DOMParser().parseFromString(
    decodeURIComponent(url.split(",")[1]!),
    "image/svg+xml",
  );
  expect(image.querySelector("text")?.textContent).toBe("A & B");
  expect(image.querySelector("style")?.textContent).toBe("@font-face{font-family:test}");
});
