import { useLayoutEffect, useRef } from "react";

import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { TextLink } from "@/components/ui/text-link";
import { outputSegments } from "@/lib/agents/harness/sign-in-output";

function positionedSegments(output: string) {
  let start = 0;
  return outputSegments(output).map((segment) => {
    const positioned = { ...segment, start };
    start += segment.text.length;
    return positioned;
  });
}

/** A native command's output. It follows new output unless the user scrolled up. */
export function OutputLog({ output, label }: { output: string; label: string }) {
  const log = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    const element = log.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Follow the end of the log after new output renders.
  }, [output]);
  return (
    <CodeBlock size="sm">
      <CodeBlockContent
        ref={log}
        role="log"
        aria-label={label}
        wrap
        onScroll={(event) => {
          const element = event.currentTarget;
          following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 16;
        }}
        className="max-h-72 min-h-32"
      >
        {output ? (
          positionedSegments(output).map((segment) =>
            segment.href ? (
              <TextLink key={segment.start} href={segment.href}>
                {segment.text}
              </TextLink>
            ) : (
              <span key={segment.start}>{segment.text}</span>
            ),
          )
        ) : (
          <span className="text-muted-foreground">No output yet.</span>
        )}
      </CodeBlockContent>
    </CodeBlock>
  );
}
