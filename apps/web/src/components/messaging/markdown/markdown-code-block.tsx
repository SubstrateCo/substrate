import { useQuery } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { diagramSourceError, type DiagramLanguage } from "./diagram-source";
import { renderDiagram } from "./render-diagram";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { useTheme } from "@/components/theme/theme-context";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { ControlTarget } from "@/components/ui/control-target";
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
      <div className="typeset-scroll" role="region" aria-label={`${language} diagram`} tabIndex={0}>
        <Image
          src={diagram.data}
          alt={`${language} diagram`}
          className="mx-auto max-w-full"
          onLoad={({ currentTarget }) => {
            currentTarget.style.minWidth = `${Math.round(currentTarget.naturalWidth * 0.85)}px`;
          }}
        />
      </div>
    );
  }
  return (
    <div ref={container} className="min-h-24 p-3" aria-busy={diagram.isFetching}>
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
  return (
    <CodeBlock size="sm">
      <ControlTarget asChild mode="coarse">
        <div
          className={
            language && !showSource
              ? "absolute top-1 right-1 z-10 flex rounded-md bg-popover px-1 opacity-0 shadow-xs transition-opacity group-focus-within/code-block:opacity-100 group-hover/code-block:opacity-100 pointer-coarse:opacity-100"
              : "flex justify-end border-b px-1"
          }
        >
          {language && (
            <Button variant="ghost" size="xs" onClick={() => setShowSource(!showSource)}>
              {showSource ? "View diagram" : "View source"}
            </Button>
          )}
          <CopyButton
            labelled
            label={language ? "Copy source" : "Copy code"}
            successMessage={language ? "Source copied" : "Code copied"}
            onCopy={() => navigator.clipboard.writeText(code)}
          />
        </div>
      </ControlTarget>
      {language && (
        <div hidden={showSource}>
          <DiagramPreview source={code} language={language} />
        </div>
      )}
      {(!language || showSource) && <CodeBlockContent>{code}</CodeBlockContent>}
    </CodeBlock>
  );
}
