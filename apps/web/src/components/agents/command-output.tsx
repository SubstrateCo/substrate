import type { HarnessRunStatus } from "@substrate/contracts/harness-runtime";

import { useLayoutEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Spinner } from "@/components/ui/spinner";
import { TextLink } from "@/components/ui/text-link";
import { outputSegments } from "@/lib/agents/harness/sign-in-output";
import { CircleAlert, CircleCheck, CircleSlash } from "lucide-react";

type CommandState = HarnessRunStatus | "starting";

const statusIcons = {
  starting: <Spinner aria-hidden="true" />,
  running: <Spinner aria-hidden="true" />,
  succeeded: <CircleCheck aria-hidden="true" className="text-success" />,
  failed: <CircleAlert aria-hidden="true" className="text-destructive" />,
  cancelled: <CircleSlash aria-hidden="true" />,
};

/** The state of a native command, such as a sign-in or an install. */
export function CommandStatus({
  status,
  ...messages
}: { status: CommandState } & Record<Exclude<CommandState, "cancelled">, string>) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm [&>svg]:size-4 [&>svg]:shrink-0">
      {statusIcons[status]}
      <span className="min-w-0">{status === "cancelled" ? "Cancelled" : messages[status]}</span>
    </p>
  );
}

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

/** Cancel while the command runs; then close, and try again unless it succeeded. */
export function CommandFooter({
  status,
  onCancel,
  onRetry,
  onClose,
}: {
  /** Installs report the same statuses as sign-ins. */
  status: CommandState;
  onCancel: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  if (status === "starting" || status === "running")
    return (
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
    );
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row">
      <Button type="button" variant="outline" onClick={onClose}>
        Close
      </Button>
      {status !== "succeeded" && (
        <Button type="button" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
