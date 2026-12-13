import { diagramSourceError, type DiagramLanguage } from "./diagram-source";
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
    const render =
      language === "mermaid"
        ? (await loadMermaidRenderer()).renderMermaid
        : (await loadPlantUmlRenderer()).renderPlantUml;
    signal.throwIfAborted();
    const svg = await render(source, dark);
    signal.throwIfAborted();
    // SVG in an image has no scripts, navigation, or external subresource loads.
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  queue = result.catch(() => {});
  return result;
}
