import { mermaidTheme, type DiagramTheme } from "./diagram-theme";
import mermaid from "mermaid";

export async function renderMermaid(source: string, theme: DiagramTheme): Promise<string> {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    fontFamily: theme.fontFamily,
    themeVariables: mermaidTheme(theme),
    flowchart: {
      nodeSpacing: 28,
      rankSpacing: 36,
      padding: 12,
      curve: "linear",
    },
    themeCSS: ".node rect{rx:6;ry:6}.nodeLabel,.edgeLabel{font-weight:400}",
    htmlLabels: false,
    maxTextSize: 12_000,
    maxEdges: 300,
    // Authored configuration must not change the host's safety or resource limits.
    secure: [
      "secure",
      "securityLevel",
      "startOnLoad",
      "suppressErrorRendering",
      "maxTextSize",
      "maxEdges",
      "htmlLabels",
      "themeCSS",
      "themeVariables",
      "theme",
      "fontFamily",
      "flowchart",
    ],
  });
  const id = `diagram-${crypto.randomUUID()}`;
  const container = document.createElement("div");
  // Measure without painting or changing the message log's scroll position.
  Object.assign(container.style, { position: "fixed", opacity: "0", pointerEvents: "none" });
  document.body.append(container);
  try {
    const { svg } = await mermaid.render(id, source, container);
    // Mermaid can serialize bounds before its final node transforms have settled.
    // Measure the completed SVG once, and give image rendering explicit intrinsic dimensions.
    const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = parsed.querySelector("svg");
    if (!root) throw new Error("Diagram renderer did not return an SVG.");
    const image = document.importNode(root, true);
    container.replaceChildren(image);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const bounds = image.getBBox();
    const padding = 16;
    const width = bounds.width + padding * 2;
    const height = bounds.height + padding * 2;
    image.setAttribute("viewBox", `${bounds.x - padding} ${bounds.y - padding} ${width} ${height}`);
    image.setAttribute("width", String(width));
    image.setAttribute("height", String(height));
    return new XMLSerializer().serializeToString(image);
  } finally {
    container.remove();
  }
}
