import "@/components/test-support";
import { expect, mock, test } from "bun:test";

await mock.module("mermaid", () => ({
  default: {
    initialize: () => {},
    render: async () => ({
      // The original bounds cut off the last node and the bottom of the diagram.
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-84 -29.5 676 71" width="100%"><g/></svg>',
    }),
  },
}));
const { renderMermaid } = await import("./render-mermaid");
const theme = {
  dark: false,
  text: "#111111",
  muted: "#666666",
  surface: "#eeeeee",
  node: "#ffffff",
  border: "#cccccc",
  fontFamily: "Geist Variable",
};

test("image bounds use the completed diagram and explicit dimensions rather than the early serialized viewport", async () => {
  const prototype = window.SVGSVGElement.prototype;
  const previous = Object.getOwnPropertyDescriptor(prototype, "getBBox");
  Object.defineProperty(prototype, "getBBox", {
    configurable: true,
    value: () => new DOMRect(8, 8, 538, 49),
  });
  const children = document.body.childElementCount;
  try {
    const result = await renderMermaid("flowchart LR\nA-->B", theme);
    const image = new DOMParser().parseFromString(result, "image/svg+xml").querySelector("svg")!;
    expect(image.getAttribute("viewBox")).toBe("-8 -8 570 81");
    expect(image.getAttribute("width")).toBe("570");
    expect(image.getAttribute("height")).toBe("81");
    expect(document.body.childElementCount).toBe(children);
  } finally {
    if (previous) Object.defineProperty(prototype, "getBBox", previous);
    else Reflect.deleteProperty(prototype, "getBBox");
  }
});
