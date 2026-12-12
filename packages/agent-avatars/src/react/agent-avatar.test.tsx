import { renderToStaticMarkup } from "react-dom/server";

import { BODIES } from "../config/presets.ts";
import { AgentAvatar } from "./agent-avatar.tsx";
import { expect, test } from "bun:test";

test("each avatar draws the outline on its body and keeps to seven SVG descendants", () => {
  for (const body of BODIES) {
    const parts: string[] = [];
    new HTMLRewriter()
      .on("svg *", {
        element(node) {
          parts.push(node.getAttribute("data-part") ?? "");
          if (node.getAttribute("data-part") === "body")
            expect(node.getAttribute("vector-effect")).toBe("non-scaling-stroke");
        },
      })
      .transform(renderToStaticMarkup(<AgentAvatar body={body} />));
    expect(parts).toContain("body");
    expect(parts.filter((part) => part === "eye")).toHaveLength(2);
    expect(parts.filter((part) => part === "particle")).toHaveLength(3);
    expect(parts.length).toBeLessThanOrEqual(7);
  }
});
