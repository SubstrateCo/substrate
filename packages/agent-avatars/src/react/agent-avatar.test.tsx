import { renderToStaticMarkup } from "react-dom/server";

import { BODIES } from "../config/presets.ts";
import { AgentAvatar } from "./agent-avatar.tsx";
import { expect, test } from "bun:test";

test("each avatar keeps its face and effects within eight SVG descendants", () => {
  for (const body of BODIES) {
    const parts: string[] = [];
    new HTMLRewriter()
      .on("svg *", {
        element(node) {
          parts.push(node.getAttribute("data-part") ?? "");
        },
      })
      .transform(renderToStaticMarkup(<AgentAvatar body={body} />));
    expect(parts).toContain("body");
    expect(parts).toContain("outline");
    expect(parts.filter((part) => part === "eye")).toHaveLength(2);
    expect(parts.filter((part) => part === "particle")).toHaveLength(3);
    expect(parts.length).toBeLessThanOrEqual(8);
  }
});
