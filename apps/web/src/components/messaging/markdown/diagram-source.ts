export type DiagramLanguage = "mermaid" | "plantuml";

export function diagramLanguage(className: string | undefined): DiagramLanguage | undefined {
  if (!className) return;
  const language = /(?:^|\s)language-(\S+)/.exec(className)?.[1]?.toLowerCase();
  if (language === "mermaid") return "mermaid";
  if (language === "plantuml" || language === "puml") return "plantuml";
}

// Bound layout work before loading either engine. Keep oversized diagrams as copyable source.
export const maxDiagramLength = 12_000;

export function diagramSourceError(source: string, language: DiagramLanguage): string | undefined {
  if (source.length > maxDiagramLength) return "Diagram is too large to preview.";
  if (!source.trim()) return "Diagram source is empty.";
  if (language === "mermaid" && /(?:\burl\s*\(|\bimg\s*:|<img\b|<image\b)/i.test(source))
    return "Diagram images and external styles are not supported.";
  if (language === "plantuml" && /^\s*!(?:include\w*|import)\b/im.test(source))
    return "Diagram includes are not supported. Paste the full diagram source instead.";
  return;
}
