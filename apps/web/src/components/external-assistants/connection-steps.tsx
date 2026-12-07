import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import type { ReactNode } from "react";

import { InlineWebhookForm } from "./instant-replies-row";
import { ServerUrlReveal } from "./key-reveal";
import { SetupPromptButton } from "./setup-prompt-button";
import { WithReason } from "./with-reason";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { ownScheduleNote, testMessageCopy } from "@/lib/external-assistants/connection-copy";
import type {
  AssistantSetup,
  SetupLine,
  SetupLineState,
} from "@/lib/external-assistants/connection-steps";
import { useSendTestMessage } from "@/queries/external-assistants/test-message";
import { cn } from "cn";
import { Check, CircleAlert, KeyRound, MessageCircle, Webhook } from "lucide-react";

const spoken: Record<SetupLineState, string> = {
  done: " (done)",
  pending: " (not yet)",
  attention: " (needs you)",
  before: " (done before)",
};

const notConnectedReason = "Connect the assistant first.";

/** Where the checklist sits: the new assistant flow sets things up in place; settings leads on. */
export type ChecklistPlacement = "flow" | "settings";

/** The test message line's control: send it, then wait for the reply. No timer: the list updates. */
function TestMessageAction({
  assistant,
  setup,
  sent,
  onSent,
}: {
  assistant: ExternalAssistantConfiguration;
  setup: AssistantSetup;
  sent: boolean;
  onSent: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const send = useSendTestMessage(organizationId);
  const off = !assistant.enabled;
  let reason: string | undefined;
  if (!setup.connected) reason = notConnectedReason;
  if (off) reason = "Turn the assistant on to use this.";
  if (sent)
    return (
      <div className="grid min-w-0 gap-1">
        <p role="status" className="flex items-center gap-2 text-sm">
          <Spinner aria-hidden="true" />
          {testMessageCopy.waiting}
        </p>
        {!setup.instant && <p className="text-muted-foreground">{testMessageCopy.slow}</p>}
      </div>
    );
  return (
    <div className="grid min-w-0 gap-2">
      <FormMessage error={send.error} errorDescription="We couldn't send the test message." />
      <div>
        <WithReason reason={reason}>
          <PendingButton
            type="button"
            variant="outline"
            pending={send.isPending}
            disabled={!!reason}
            onClick={() => send.mutate(assistant.id, { onSuccess: onSent })}
          >
            <MessageCircle aria-hidden="true" />
            Send a test message
          </PendingButton>
        </WithReason>
      </div>
      {!setup.instant && setup.connected && (
        <p className="text-muted-foreground">{testMessageCopy.slow}</p>
      )}
    </div>
  );
}

/** Moves focus to the settings row that changes the line, such as Instant replies. */
function focusRowButton(id: string) {
  const target = document.getElementById(id);
  target?.scrollIntoView({ block: "center" });
  target?.focus();
}

function LineAction({
  line,
  assistant,
  setup,
  mcpUrl,
  placement,
  testSent,
  onTestSent,
  onCreateKey,
  instantButtonId,
}: ChecklistProps & { line: SetupLine }) {
  const off = !assistant.enabled;
  switch (line.action) {
    case "copy_prompt":
      return (
        <div>
          <SetupPromptButton
            provider={assistant.provider}
            mcpUrl={mcpUrl}
            assistantName={assistant.name}
            disabled={off}
          />
        </div>
      );
    case "copy_url":
      // Settings shows the Server URL row above the checklist.
      return placement === "flow" ? <ServerUrlReveal value={mcpUrl} /> : null;
    case "create_key":
      return onCreateKey ? (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={(event) => onCreateKey(event.currentTarget)}
          >
            <KeyRound aria-hidden="true" />
            Create key
          </Button>
        </div>
      ) : null;
    case "webhook":
      if (placement === "flow")
        return <InlineWebhookForm assistant={assistant} idPrefix={`${assistant.id}-webhook`} />;
      return instantButtonId ? (
        <div>
          <Button type="button" variant="outline" onClick={() => focusRowButton(instantButtonId)}>
            <Webhook aria-hidden="true" />
            Go to Instant replies
          </Button>
        </div>
      ) : null;
    case "send_test":
      return (
        <TestMessageAction
          assistant={assistant}
          setup={setup}
          sent={testSent}
          onSent={onTestSent}
        />
      );
    case null:
      return null;
  }
}

type ChecklistProps = {
  assistant: ExternalAssistantConfiguration;
  setup: AssistantSetup;
  /** The assistant's own MCP URL, which the setup prompt names. */
  mcpUrl: string;
  placement: ChecklistPlacement;
  /** The owner sent the test message in this session; the line waits for the reply. */
  testSent: boolean;
  onTestSent: () => void;
  /** Settings only: opens the key dialog from the launching button. */
  onCreateKey?: (launcher: HTMLElement) => void;
  /** Settings only: the Instant replies row's button, where the webhook line leads. */
  instantButtonId?: string;
};

function Marker({ state, index }: { state: SetupLineState; index: number }): ReactNode {
  if (state === "done") return <Check className="size-3" />;
  if (state === "attention") return <CircleAlert className="size-3.5" />;
  return index + 1;
}

/**
 * The setup checklist, top to bottom, from `assistantSetup`: Connected, Instant replies, Test
 * message. The markers match `StepList`; each line says what it means now and when it happened,
 * and the open lines offer the one thing to do. A line done before, below an open one, stays
 * quiet: its number, its date and a note.
 */
export function SetupChecklist(props: ChecklistProps) {
  const { setup } = props;
  const current = setup.lines.findIndex(
    (line) => line.state === "pending" || line.state === "attention",
  );
  return (
    <div className="grid min-w-0 gap-4">
      <ol aria-label="Setup checklist" className="grid min-w-0 gap-4">
        {setup.lines.map((line, index) => {
          const active = index === current;
          const done = line.state === "done";
          const attention = line.state === "attention";
          return (
            <li
              key={line.key}
              aria-current={active ? "step" : undefined}
              className="flex min-w-0 items-start gap-3"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded-full border text-xs tabular-nums",
                  done && "border-primary bg-primary text-primary-foreground",
                  attention && "border-warning text-warning",
                  active && !attention && "border-primary text-primary",
                  !done && !active && "text-muted-foreground",
                )}
              >
                <Marker state={line.state} index={index} />
              </span>
              <div className="grid min-w-0 flex-1 gap-2 text-sm">
                <div className="grid min-w-0 gap-0.5">
                  {/* The time keeps its line beside the title and never wraps under it. */}
                  <p className="flex min-w-0 items-baseline gap-2">
                    <span
                      className={cn(
                        "min-w-0 truncate font-medium",
                        !done && !active && "text-muted-foreground",
                      )}
                    >
                      {line.title}
                      <span className="sr-only">{spoken[line.state]}</span>
                    </span>
                    {line.at && (
                      <Timestamp
                        value={line.at}
                        className="shrink-0 text-xs whitespace-nowrap text-muted-foreground"
                      />
                    )}
                  </p>
                  <p className="text-muted-foreground">
                    {line.detail}
                    {line.until && (
                      <>
                        {" "}
                        <Timestamp value={line.until} format="datetime" />
                      </>
                    )}
                  </p>
                </div>
                {/* The current line offers its one action; the test can be sent once connected. */}
                {!done && (active || (line.key === "test" && setup.connected)) && (
                  <LineAction {...props} line={line} />
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!setup.wake && <p className="text-sm text-muted-foreground">{ownScheduleNote}</p>}
    </div>
  );
}
