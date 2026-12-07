import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { useId, useState } from "react";

import type { CardChange } from "./assistant-settings";
import { ConnectionSteps } from "./connection-steps";
import { EventSubscriptionRow, InstantRepliesRow } from "./instant-replies-row";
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
import { connectionSteps, setupComplete } from "@/lib/external-assistants/connection-steps";
import { takesEvents } from "@/lib/external-assistants/event-subscriptions";
import { shownKeyStart } from "@/lib/external-assistants/key";
import { providerLabel } from "@/lib/external-assistants/providers";
import { hasSetupPrompt } from "@/lib/external-assistants/setup-prompt";
import { takesWebhook } from "@/lib/external-assistants/webhook";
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

/**
 * How the assistant connects. The switch and the key, or the sign-in connection, always show.
 * While setup is incomplete, the server URL, the setup prompt and the steps show what to do next;
 * once every step is done, they fold behind one quiet row.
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
  const { connection, verifiedAt } = assistant;
  const off = !assistant.enabled;
  const steps = connectionSteps(assistant);
  const complete = setupComplete(steps);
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
  // A state, not a setup step: it stays in view once setup folds away.
  const instantReplies = takesEvents(assistant.provider) ? (
    <EventSubscriptionRow assistant={assistant} />
  ) : (
    takesWebhook(assistant.provider) && (
      <InstantRepliesRow assistant={assistant} offReason={off ? offReason : undefined} />
    )
  );
  const setupPrompt = promptReady(assistant) && (
    <SetupPromptRow assistant={assistant} mcpUrl={mcpUrl} off={off} />
  );
  const error = (
    <FormMessage
      error={enabled.error}
      errorDescription="We couldn't save that change. Try again."
    />
  );
  if (!complete)
    return (
      <SettingsSection title="Connection">
        <SettingsCard>
          <SettingsRows>
            {toggle}
            <ServerUrlRow mcpUrl={mcpUrl} />
            {keyRow}
            {setupPrompt}
            {instantReplies}
          </SettingsRows>
          {error}
        </SettingsCard>
        <SettingsCard title="Setup progress">
          <ConnectionSteps steps={steps} />
        </SettingsCard>
      </SettingsSection>
    );
  const detailsId = `${id}-setup-details`;
  return (
    <SettingsSection title="Connection">
      <SettingsCard>
        {/* The revealed rows join the list only while open, so a closed list ends at Setup. */}
        <SettingsRows>
          {toggle}
          {keyRow}
          {instantReplies}
          <SettingsRow
            label="Setup"
            description={
              verifiedAt && (
                <>
                  Complete · first reply <Timestamp value={verifiedAt} />
                </>
              )
            }
            control={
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
            }
          />
          {detailsOpen && <ServerUrlRow mcpUrl={mcpUrl} />}
          {detailsOpen && setupPrompt}
        </SettingsRows>
        {/* The steps are their own group, so they never read as part of the setup prompt row. */}
        {detailsOpen && (
          <section
            id={detailsId}
            aria-labelledby={`${detailsId}-title`}
            className="grid min-w-0 gap-3 border-t pt-4 sm:gap-4 sm:pt-5"
          >
            <GroupTitle id={`${detailsId}-title`} title="Setup steps" />
            <ConnectionSteps steps={steps} />
          </section>
        )}
        {error}
      </SettingsCard>
    </SettingsSection>
  );
}
