import type { HarnessRunStatus } from "@substrate/contracts/harness-runtime";

import { useLayoutEffect, useRef, type ReactNode } from "react";

import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
function CommandStatus({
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

/** A native command's output. It follows new output unless the user scrolled up. */
export function OutputLog({ output, label }: { output: string; label: string }) {
  const log = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    const element = log.current;
    if (!output) following.current = true;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [output]);
  const segments = output ? outputSegments(output) : [];
  const occurrences = new Map<string, number>();
  return (
    <CodeBlock size="sm" wrap viewport="log">
      <CodeBlockContent
        ref={log}
        role="log"
        aria-label={label}
        onScroll={(event) => {
          const element = event.currentTarget;
          following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 16;
        }}
      >
        {segments.length ? (
          segments.map((segment, index) => {
            if (!segment.href) return <span key={index}>{segment.text}</span>;
            const occurrence = occurrences.get(segment.href) ?? 0;
            occurrences.set(segment.href, occurrence + 1);
            return (
              <TextLink key={`${segment.href}:${occurrence}`} href={segment.href}>
                {segment.text}
              </TextLink>
            );
          })
        ) : (
          <span className="text-muted-foreground">No output yet.</span>
        )}
      </CodeBlockContent>
    </CodeBlock>
  );
}

/** Shared modal shell for native CLI command progress (sign-in, update). */
export function CommandDialog(props: {
  title: string;
  description: string;
  status: CommandState;
  displayStatus?: CommandState;
  messages: Record<Exclude<CommandState, "cancelled">, string>;
  error?: Error | null;
  errorDescription: string;
  onCancel: () => void;
  onRetry: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const running = props.status === "starting" || props.status === "running";
  return (
    <Dialog open onOpenChange={(open) => !open && (running ? props.onCancel() : props.onClose())}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <CommandStatus status={props.displayStatus ?? props.status} {...props.messages} />
          {props.children}
          <FormMessage error={props.error} errorDescription={props.errorDescription} />
        </DialogBody>
        <DialogFooter>
          {running ? (
            <Button type="button" variant="outline" onClick={props.onCancel}>
              Cancel
            </Button>
          ) : (
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" onClick={props.onClose}>
                Close
              </Button>
              {props.status !== "succeeded" && (
                <Button type="button" onClick={props.onRetry}>
                  Try again
                </Button>
              )}
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
