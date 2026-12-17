import { useQuery } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { diagramSourceError, type DiagramLanguage } from "./diagram-source";
import { renderDiagram } from "./render-diagram";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { useTheme } from "@/components/theme/theme-context";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Image } from "@/components/ui/image";

function DiagramPreview({ source, language }: { source: string; language: DiagramLanguage }) {
  const { resolvedTheme } = useTheme();
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [settledSource, setSettledSource] = useState<string>();
  const error = diagramSourceError(source, language);
  useEffect(() => {
    const element = container.current;
    if (!element || error) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [error]);
  useEffect(() => {
    if (!visible || error) return;
    // Coalesce streamed edits before starting expensive layout.
    const timer = setTimeout(() => setSettledSource(source), 200);
    return () => clearTimeout(timer);
  }, [source, visible, error]);
  const diagram = useQuery({
    queryKey: ["markdown-diagram", language, source, resolvedTheme],
    queryFn: ({ signal }) => renderDiagram(source, language, resolvedTheme === "dark", signal),
    enabled: visible && !error && settledSource === source,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === language && query.queryKey[3] === resolvedTheme ? previous : undefined,
  });
  let content = (
    <p className="text-muted-foreground" role="status">
      Loading diagram…
    </p>
  );
  if (error || diagram.isError) {
    content = (
      <p className="text-muted-foreground">
        Unable to preview diagram. {error || "View the source to check its syntax."}
      </p>
    );
  } else if (diagram.data) {
    content = (
      <div
        className="overflow-x-auto"
        role="region"
        aria-label={`${language} diagram`}
        tabIndex={0}
      >
        <div className="mx-auto w-fit max-w-full">
          <Image
            src={diagram.data}
            alt={`${language} diagram`}
            layout="fluid"
            onLoad={({ currentTarget }) => {
              if (currentTarget.parentElement)
                currentTarget.parentElement.style.minWidth = `${Math.round(currentTarget.naturalWidth * 0.85)}px`;
            }}
            onError={({ currentTarget }) => {
              currentTarget.parentElement?.style.removeProperty("min-width");
            }}
          />
        </div>
      </div>
    );
  }
  return (
    <div ref={container} className="px-2 pt-1 pb-3" aria-busy={diagram.isFetching}>
      {content}
    </div>
  );
}

export function MarkdownCodeBlock({
  code,
  language,
}: {
  code: string;
  language?: DiagramLanguage;
}) {
  const [showSource, setShowSource] = useState(false);
  const block = (
    <CodeBlock size="sm">
      <div
        className={
          language
            ? "flex flex-wrap items-center justify-end px-1 py-0.5 text-muted-foreground"
            : "flex justify-end border-b px-1"
        }
      >
        {language && (
          <span className="mr-auto pl-2 font-medium">
            {language === "mermaid" ? "Mermaid" : "PlantUML"}
          </span>
        )}
        {language && (
          <Button
            variant="ghost"
            size="xs"
            touchTarget="coarse"
            onClick={() => setShowSource(!showSource)}
          >
            {showSource ? "View diagram" : "View source"}
          </Button>
        )}
        <CopyButton
          touchTarget="coarse"
          size={language ? "icon-xs" : "xs"}
          labelled={!language}
          label={language ? "Copy source" : "Copy code"}
          successMessage={language ? "Source copied" : "Code copied"}
          onCopy={() => navigator.clipboard.writeText(code)}
        />
      </div>
      {language && (
        <div hidden={showSource}>
          <DiagramPreview source={code} language={language} />
        </div>
      )}
      {(!language || showSource) && <CodeBlockContent>{code}</CodeBlockContent>}
    </CodeBlock>
  );
  return (
    <div
      data-slot={language ? "markdown-diagram" : "markdown-code-block"}
      className="mx-auto w-fit min-w-0 max-w-full"
    >
      {block}
    </div>
  );
}
