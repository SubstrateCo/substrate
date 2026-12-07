import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { useId, useState } from "react";

import type { CardChange } from "./assistant-settings";
import { ConnectionSteps } from "./connection-steps";
import { ServerUrlReveal } from "./key-reveal";
import { SetupPromptButton } from "./setup-prompt-button";
import { WithReason } from "./with-reason";
import { Tag } from "@/components/feedback/badges/tag";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { InlineNotice } from "@/components/feedback/inline-notice";
import {
  SettingsCard,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { connectionSteps } from "@/lib/external-assistants/connection-steps";
import { shownKeyStart } from "@/lib/external-assistants/key";
import { providerLabel } from "@/lib/external-assistants/providers";
import { hasSetupPrompt } from "@/lib/external-assistants/setup-prompt";
import { formatRelativeTime } from "@/lib/format/date";
import { ChevronDown, KeyRound, PowerOff } from "lucide-react";

export const offReason = "Turn the assistant on to use this.";

function keyDescription({ keyPrefix, keyCreatedAt }: ExternalAssistantConfiguration["connection"]) {
  if (!keyPrefix)
    return "No key yet. Create one, then paste it into the assistant's connector form.";
  const start = shownKeyStart(keyPrefix);
  return keyCreatedAt ? `${start} · created ${formatRelativeTime(keyCreatedAt)}` : start;
}

/** The assistant's own MCP URL, for its connector. */
function ServerUrlRow({ mcpUrl }: { mcpUrl: string }) {
  return (
    <SettingsRow
      label="Server URL"
      description="Paste this URL into your assistant's connector."
      control={null}
    >
      <ServerUrlReveal value={mcpUrl} />
    </SettingsRow>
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
      description="Paste it into your assistant's chat. It has no key."
      control={
        <WithReason reason={off ? offReason : undefined}>
          <SetupPromptButton provider={assistant.provider} mcpUrl={mcpUrl} disabled={off} />
        </WithReason>
      }
    />
  );
}

/**
 * How the assistant connects. The switch and the key always show. While setup is incomplete, the
 * server URL, the setup prompt and the steps show what to do next; once every step is done, they
 * fold behind one quiet row.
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
  const complete = steps.every((step) => step.done);
  const toggle = (
    <SettingsToggle
      id={`${id}-enabled`}
      label="On"
      // The notice above says what off means, so the switch does not repeat it.
      description={off ? undefined : "When off, the assistant cannot read or post here."}
      checked={enabled.pending ? !assistant.enabled : assistant.enabled}
      disabled={enabled.pending}
      onCheckedChange={(next) => {
        enabled.reset();
        enabled.save(next);
      }}
    />
  );
  const keyRow = (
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
  const notice = off && (
    <InlineNotice icon={PowerOff}>This assistant is off. It cannot read or post here.</InlineNotice>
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
          {notice}
          <SettingsRows>
            {toggle}
            <ServerUrlRow mcpUrl={mcpUrl} />
            {keyRow}
            <SetupPromptRow assistant={assistant} mcpUrl={mcpUrl} off={off} />
          </SettingsRows>
          {error}
        </SettingsCard>
        <SettingsCard title="Setup progress">
          <ConnectionSteps steps={steps} />
        </SettingsCard>
      </SettingsSection>
    );
  return (
    <SettingsSection title="Connection">
      <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
        <SettingsCard>
          {notice}
          <SettingsRows>
            {toggle}
            {keyRow}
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
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="disclosure" size="sm" className="group/setup">
                    {detailsOpen ? "Hide setup details" : "Show setup details"}
                    <ChevronDown
                      aria-hidden="true"
                      className="transition-transform duration-150 ease-out group-data-[state=closed]/setup:-rotate-90"
                    />
                  </Button>
                </CollapsibleTrigger>
              }
            />
          </SettingsRows>
          <CollapsibleContent>
            <div className="grid min-w-0 gap-4">
              <SettingsRows>
                <ServerUrlRow mcpUrl={mcpUrl} />
                <SetupPromptRow assistant={assistant} mcpUrl={mcpUrl} off={off} />
              </SettingsRows>
              <ConnectionSteps steps={steps} />
            </div>
          </CollapsibleContent>
          {error}
        </SettingsCard>
      </Collapsible>
    </SettingsSection>
  );
}
