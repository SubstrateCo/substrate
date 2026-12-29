import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { diagramSourceError, type DiagramLanguage } from "./diagram-source";
import { renderDiagram } from "./render-diagram";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { useTheme } from "@/components/theme/theme-context";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Image } from "@/components/ui/image";

function DiagramPreview({ source, language }: { source: string; language: DiagramLanguage }) {
  const { resolvedTheme } = useTheme();
  const client = useQueryClient();
  const container = useRef<HTMLDivElement>(null);
  const queryKey = ["markdown-diagram", language, source, resolvedTheme] as const;
  const cached = client.getQueryData<string>(queryKey) !== undefined;
  const [visible, setVisible] = useState(cached);
  const [settledSource, setSettledSource] = useState<string | undefined>(() =>
    cached ? source : undefined,
  );
  const error = diagramSourceError(source, language);

  useEffect(() => {
    const element = container.current;
    if (!element || error || visible) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setVisible(true);
      observer.disconnect();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [error, visible]);

  useEffect(() => {
    if (!visible || error || cached) return;
    const timer = setTimeout(() => setSettledSource(source), 200);
    return () => clearTimeout(timer);
  }, [source, visible, error, cached]);

  const diagram = useQuery({
    queryKey,
    queryFn: ({ signal }) => renderDiagram(source, language, resolvedTheme === "dark", signal),
    enabled: cached || (visible && !error && settledSource === source),
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === language && query.queryKey[3] === resolvedTheme ? previous : undefined,
  });

  let content: ReactNode;
  if (error || diagram.isError)
    content = (
      <p className="text-muted-foreground">
        Unable to preview diagram. {error || "View the source to check its syntax."}
      </p>
    );
  else if (diagram.data)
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
            onError={({ currentTarget }) =>
              currentTarget.parentElement?.style.removeProperty("min-width")
            }
          />
        </div>
      </div>
    );
  else
    content = (
      <p className="text-muted-foreground" role="status">
        Loading diagram…
      </p>
    );

  return (
    <div ref={container} className="px-2 pt-1 pb-3" aria-busy={diagram.isFetching}>
      {content}
    </div>
  );
}

const copySource = {
  size: "icon-xs",
  label: "Copy source",
  successMessage: "Source copied",
} as const;
const copyCode = {
  size: "xs",
  labelled: true,
  label: "Copy code",
  successMessage: "Code copied",
} as const;

export function MarkdownCodeBlock({
  code,
  language,
}: {
  code: string;
  language?: DiagramLanguage;
}) {
  const [showSource, setShowSource] = useState(false);
  return (
    <div
      data-slot={language ? "markdown-diagram" : "markdown-code-block"}
      className="mx-auto w-fit max-w-full min-w-0"
    >
      <CodeBlock size="sm">
        <div
          className={
            language
              ? "flex flex-wrap items-center justify-end px-1 py-0.5 text-muted-foreground"
              : "flex justify-end border-b px-1"
          }
        >
          {language && (
            <>
              <span className="mr-auto pl-2 font-medium">
                {language === "mermaid" ? "Mermaid" : "PlantUML"}
              </span>
              <Button
                variant="ghost"
                size="xs"
                touchTarget="coarse"
                onClick={() => setShowSource(!showSource)}
              >
                {showSource ? "View diagram" : "View source"}
              </Button>
            </>
          )}
          <CopyButton
            touchTarget="coarse"
            {...(language ? copySource : copyCode)}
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
    </div>
  );
}
