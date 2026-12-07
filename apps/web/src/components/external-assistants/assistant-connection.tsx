import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { useId, useState } from "react";

import type { CardChange } from "./assistant-settings";
import { SetupChecklist } from "./connection-steps";
import { EventSubscriptionRow, InstantRepliesRow, SignalUrlRow } from "./instant-replies-row";
import { SetupPromptButton } from "./setup-prompt-button";
import { SignInConnectionRow } from "./sign-in-connection-row";
import { WithReason } from "./with-reason";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import {
  GroupTitle,
  SettingsCard,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useCopyText } from "@/hooks/use-copy-text";
import { connectionCopy } from "@/lib/external-assistants/connection-copy";
import { assistantSetup, type AssistantSetup } from "@/lib/external-assistants/connection-steps";
import { shownKeyStart } from "@/lib/external-assistants/key";
import { providerLabel } from "@/lib/external-assistants/providers";
import { hasSetupPrompt } from "@/lib/external-assistants/setup-prompt";
import { formatRelativeTime } from "@/lib/format/date";
import { ChevronDown, ChevronRight, Copy, KeyRound, PowerOff } from "lucide-react";
import { toast } from "sonner";

export const offReason = "Turn the assistant on to use this.";

function keyDescription({ keyPrefix, keyCreatedAt }: ExternalAssistantConfiguration["connection"]) {
  if (!keyPrefix) return connectionCopy.key.state;
  const start = shownKeyStart(keyPrefix);
  return keyCreatedAt ? `${start} · created ${formatRelativeTime(keyCreatedAt)}` : start;
}

/**
 * The assistant's own MCP URL, laid out as the Key row: the value as the row's one line, cut to
 * fit with the whole URL in a tooltip, and a labelled button that copies the whole URL.
 */
function ServerUrlRow({ mcpUrl }: { mcpUrl: string }) {
  const copy = useCopyText();
  return (
    <SettingsRow
      label="Server URL"
      description={
        <ActionTooltip label={mcpUrl}>
          <span className="block truncate">{mcpUrl}</span>
        </ActionTooltip>
      }
      control={
        <Button
          type="button"
          variant="outline"
          aria-busy={copy.isPending}
          onClick={() =>
            copy.mutate(mcpUrl, {
              onSuccess: () => toast.success("Server URL copied."),
              onError: () => toast.error("Couldn't copy the server URL."),
            })
          }
        >
          <Copy aria-hidden="true" />
          Copy URL
        </Button>
      }
    />
  );
}

function SetupPromptRow({
  assistant,
  mcpUrl,
  off,
}: {
  assistant: ExternalAssistantConfiguration;
  mcpUrl: string;
  off: boolean;
}) {
  if (!hasSetupPrompt(assistant.provider))
    return (
      <SettingsRow
        label="Setup prompt"
        description={`Connecting ${providerLabel(assistant.provider)} is not available yet.`}
        control={<Tag className="shrink-0">Coming soon</Tag>}
      />
    );
  return (
    <SettingsRow
      label="Setup prompt"
      description={connectionCopy[assistant.connection.kind].setupPrompt}
      control={
        <WithReason reason={off ? offReason : undefined}>
          <SetupPromptButton
            provider={assistant.provider}
            mcpUrl={mcpUrl}
            assistantName={assistant.name}
            disabled={off}
          />
        </WithReason>
      }
    />
  );
}

/**
 * The setup prompt helps only once the assistant can use it: at once for a key assistant, after
 * the owner allowed the sign-in for one that signs in.
 */
const promptReady = ({ connection }: ExternalAssistantConfiguration) =>
  connection.kind === "key" || !!connection.connectedAt;

/** How the server wakes the assistant at once, as a row: the owner's webhook, or a read-only state. */
function InstantRepliesState({
  assistant,
  setup,
  off,
  buttonId,
}: {
  assistant: ExternalAssistantConfiguration;
  setup: AssistantSetup;
  off: boolean;
  buttonId: string;
}) {
  switch (setup.wake) {
    case "webhook":
      return (
        <InstantRepliesRow
          assistant={assistant}
          offReason={off ? offReason : undefined}
          buttonId={buttonId}
        />
      );
    case "mcp_event":
      return <EventSubscriptionRow assistant={assistant} />;
    case "signal_url":
      return <SignalUrlRow assistant={assistant} />;
    case null:
      return null;
  }
}

/** "Complete · first reply 2m", or how many checklist lines are done. */
function SetupSummary({ setup, verifiedAt }: { setup: AssistantSetup; verifiedAt: string | null }) {
  if (setup.complete)
    return verifiedAt ? (
      <>
        Complete · first reply <Timestamp value={verifiedAt} />
      </>
    ) : (
      "Complete"
    );
  const done = setup.lines.filter((line) => line.state === "done").length;
  return `Not finished · ${done} of ${setup.lines.length} done`;
}

/**
 * How the assistant connects, in one fixed row order in every state: On, Server URL, the key or
 * the sign-in connection, Instant replies, then Setup. Only what is inside Setup folds: while
 * setup is not finished, its checklist shows; once every line is done, it folds behind the row.
 */
export function AssistantConnection({
  assistant,
  mcpUrl,
  enabled,
  onKey,
}: {
  assistant: ExternalAssistantConfiguration;
  /** The assistant's own MCP URL. */
  mcpUrl: string;
  enabled: CardChange<boolean>;
  /** Opens the key dialog from the launching button. */
  onKey: (launcher: HTMLElement) => void;
}) {
  const id = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Sent in this visit: the test line waits for the reply until the list shows it.
  const [testSent, setTestSent] = useState(false);
  const { connection, verifiedAt } = assistant;
  const off = !assistant.enabled;
  const setup = assistantSetup(assistant);
  const open = !setup.complete || detailsOpen;
  const instantButtonId = `${id}-instant-replies`;
  // Off is a state of the switch, so it reads on the switch's own row, not in a framed notice.
  const toggle = (
    <SettingsToggle
      id={`${id}-enabled`}
      label="On"
      description={
        off ? (
          <span className="inline-flex items-center gap-1.5">
            <PowerOff aria-hidden="true" className="size-3.5 shrink-0" />
            This assistant is off. It cannot read or post here.
          </span>
        ) : (
          "When off, the assistant cannot read or post here."
        )
      }
      checked={enabled.pending ? !assistant.enabled : assistant.enabled}
      disabled={enabled.pending}
      onCheckedChange={(next) => {
        enabled.reset();
        enabled.save(next);
      }}
    />
  );
  // An assistant that signs in has no key: its row shows the allowed connection instead.
  const keyRow =
    connection.kind === "oauth" ? (
      <SignInConnectionRow assistant={assistant} />
    ) : (
      <SettingsRow
        label="Key"
        description={keyDescription(connection)}
        control={
          <Button type="button" variant="outline" onClick={(event) => onKey(event.currentTarget)}>
            <KeyRound aria-hidden="true" />
            {connection.keyPrefix ? "Replace key" : "Create key"}
          </Button>
        }
      />
    );
  const detailsId = `${id}-setup-details`;
  return (
    <SettingsSection title="Connection">
      <SettingsCard>
        <SettingsRows>
          {toggle}
          <ServerUrlRow mcpUrl={mcpUrl} />
          {keyRow}
          <InstantRepliesState
            assistant={assistant}
            setup={setup}
            off={off}
            buttonId={instantButtonId}
          />
          <SettingsRow
            label="Setup"
            description={<SetupSummary setup={setup} verifiedAt={verifiedAt} />}
            control={
              setup.complete && (
                // The negative margin puts the chevron on the buttons' trailing edge above.
                <Button
                  type="button"
                  variant="disclosure"
                  size="sm"
                  className="-mr-1.5"
                  aria-expanded={detailsOpen}
                  aria-controls={detailsOpen ? detailsId : undefined}
                  onClick={() => setDetailsOpen(!detailsOpen)}
                >
                  {detailsOpen ? "Hide setup details" : "Show setup details"}
                  {detailsOpen ? (
                    <ChevronDown aria-hidden="true" data-icon="inline-end" />
                  ) : (
                    <ChevronRight aria-hidden="true" data-icon="inline-end" />
                  )}
                </Button>
              )
            }
          />
        </SettingsRows>
        {/* The checklist is its own group, so it never reads as part of the Setup row. */}
        {open && (
          <section
            id={detailsId}
            aria-labelledby={`${detailsId}-title`}
            className="grid min-w-0 gap-3 border-t pt-4 sm:gap-4 sm:pt-5"
          >
            <GroupTitle id={`${detailsId}-title`} title="Setup steps" />
            <SetupChecklist
              assistant={assistant}
              setup={setup}
              mcpUrl={mcpUrl}
              placement="settings"
              testSent={
                testSent &&
                !setup.lines.some((line) => line.key === "test" && line.state === "done")
              }
              onTestSent={() => setTestSent(true)}
              onCreateKey={onKey}
              instantButtonId={instantButtonId}
            />
            {/* Once setup is done, the prompt stays here for a new chat with the assistant. */}
            {setup.complete && promptReady(assistant) && (
              <SettingsRows>
                <SetupPromptRow assistant={assistant} mcpUrl={mcpUrl} off={off} />
              </SettingsRows>
            )}
          </section>
        )}
        <FormMessage
          error={enabled.error}
          errorDescription="We couldn't save that change. Try again."
        />
      </SettingsCard>
    </SettingsSection>
  );
}
