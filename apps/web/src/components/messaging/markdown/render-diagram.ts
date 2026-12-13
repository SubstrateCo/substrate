import { diagramSourceError, type DiagramLanguage } from "./diagram-source";
import { diagramFont, readDiagramTheme } from "./diagram-theme";
import { loadMermaidRenderer, loadPlantUmlRenderer } from "@/components/workspace/lazy-surfaces";

// Both libraries have mutable render configuration. Serialize setup and layout, not just imports.
let queue: Promise<unknown> = Promise.resolve();

export function renderDiagram(
  source: string,
  language: DiagramLanguage,
  dark: boolean,
  signal: AbortSignal,
): Promise<string> {
  const error = diagramSourceError(source, language);
  if (error) return Promise.reject(new Error(error));
  const result = queue.then(async () => {
    signal.throwIfAborted();
    const theme = readDiagramTheme(dark);
    const fontCss = await diagramFont();
    await document.fonts.load(`13px "${theme.fontFamily}"`);
    signal.throwIfAborted();
    const render =
      language === "mermaid"
        ? (await loadMermaidRenderer()).renderMermaid
        : (await loadPlantUmlRenderer()).renderPlantUml;
    signal.throwIfAborted();
    const svg = await render(source, theme);
    signal.throwIfAborted();
    const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = parsed.querySelector("svg");
    if (!root) throw new Error("Diagram renderer did not return an SVG.");
    const style = parsed.createElementNS("http://www.w3.org/2000/svg", "style");
    style.textContent = fontCss;
    root.prepend(style);
    const image = new XMLSerializer().serializeToString(root);
    // SVG in an image has no scripts, navigation, or external subresource loads.
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(image)}`;
  });
  queue = result.catch(() => {});
  return result;
}
